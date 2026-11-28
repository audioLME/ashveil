## Look-dev scene: Haven fountain + trail + first camp, built procedurally.
## Controls: right-click move · 1 Day · 2 Dusk · 3 Night + rain · V toggle fog of war
## Screenshot mode (for automated look checks):
##   Godot --path godot -- --shot=res://shots/a.png --preset=dusk --pos=0,72 --frames=90
## In the editor (@tool) the world is built too, so it shows in the 3D view. Generated
## nodes have no owner, so they are never saved into main.tscn.
@tool
extends Node3D

## Lighting preset shown in the editor viewport (the game starts on dusk unless --preset).
@export_enum("day", "dusk", "night") var editor_preset := "day":
	set(v):
		editor_preset = v
		if Engine.is_editor_hint() and env:
			apply_preset(v)
## Rebuild the world in the editor (after editing scripts/shaders it rebuilds itself
## on scene reload; tick this to force it).
@export var rebuild := false:
	set(v):
		if v and Engine.is_editor_hint() and is_inside_tree():
			_editor_build()

const GRASS_SH := preload("res://shaders/grass.gdshader")
const GROUND_SH := preload("res://shaders/ground.gdshader")
const FOLIAGE_SH := preload("res://shaders/foliage.gdshader")
const POST_SH := preload("res://shaders/post.gdshader")
const Layout = preload("res://scripts/layout.gd")
const Flora = preload("res://scripts/flora.gd")
const Trees = preload("res://scripts/trees.gd")

var L: Layout
var mat_tex: ImageTexture
var macro_tex: ImageTexture
var cam: Camera3D
var sun: DirectionalLight3D
var env: Environment
var player: Node3D
var player_light: OmniLight3D
var target := Vector3.ZERO
var moving := false
var monsters: Array = []
var grass_mats: Array = []
var leaf_mats: Array = []
const FPS_CAPS := [120, -1, 0] # -1 = half the monitor refresh rate, 0 = uncapped (vsync)
var fps_cap_i := 0
var wind_time := 0.0
var post_mat: ShaderMaterial
var vision := PackedFloat32Array()
var vision_img: Image
var vision_tex: ImageTexture
var vision_t := 0.0
var fow := true
var rain: GPUParticles3D
var motes: GPUParticles3D
var lamp_lights: Array = []
var hint: Label
var args := {}
var frame_n := 0
var cam_focus := Vector3.ZERO
var zoom := 1.0
var zoom_target := 1.0
const ZOOM_MIN := 0.4
const ZOOM_MAX := 1.2

func _ready() -> void:
	if Engine.is_editor_hint():
		_editor_build()
		return
	for a in OS.get_cmdline_user_args():
		var kv := a.trim_prefix("--").split("=", true, 1)
		args[kv[0]] = kv[1] if kv.size() > 1 else "1"
	L = Layout.new()
	mat_tex = L.make_mat_texture()
	macro_tex = L.make_macro_texture()
	if args.has("dumpmat"):
		var dimg := mat_tex.get_image()
		dimg.save_png(ProjectSettings.globalize_path("res://shots/mat_dump.png"))
		var traw := Image.create_empty(Layout.W, Layout.H, false, Image.FORMAT_L8)
		for z in range(Layout.H):
			for x in range(Layout.W):
				var v: float = L.trail[z * Layout.W + x]
				traw.set_pixel(x, z, Color(v, v, v))
		traw.resize(Layout.W * 4, Layout.H * 4, Image.INTERPOLATE_NEAREST)
		traw.save_png(ProjectSettings.globalize_path("res://shots/trail_raw.png"))
	_build_environment()
	_build_ground()
	_build_grass()
	_build_trees()
	_build_town()
	_build_shrine()
	_build_player()
	_build_monsters()
	_build_camera()
	_build_vision()
	_build_particles()
	_build_ui()
	var start := Vector2(0, 80)
	if args.has("pos"):
		var p: PackedStringArray = String(args["pos"]).split(",")
		start = Vector2(float(p[0]), float(p[1]))
	player.position = Vector3(start.x, 0, start.y)
	target = player.position
	cam_focus = player.position
	apply_preset(String(args.get("preset", "dusk")))
	if args.has("nofow"):
		_set_fow(false)
	zoom = float(args.get("zoom", "1")); zoom_target = zoom
	# debug switches for isolating rendering artifacts
	if args.has("novfog"): env.volumetric_fog_enabled = false
	if args.has("nossao"): env.ssao_enabled = false
	if args.has("noshadow"): sun.shadow_enabled = false
	if args.has("noglow"): env.glow_enabled = false
	if args.has("novsync"): DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED)
	RenderingServer.viewport_set_measure_render_time(get_viewport().get_viewport_rid(), true)

## Editor preview: the static world (terrain, grass, trees, town, lights) plus the player
## and monsters standing still. No camera, fog of war, particles, UI or game logic.
func _editor_build() -> void:
	for c in get_children():
		if c.owner == null: # generated (unsaved) nodes only; keeps EditorCam
			c.queue_free()
	lamp_lights.clear(); grass_mats.clear(); leaf_mats.clear(); monsters.clear()
	post_mat = null; rain = null; motes = null; hint = null
	L = Layout.new()
	mat_tex = L.make_mat_texture()
	macro_tex = L.make_macro_texture()
	_build_environment()
	_build_ground()
	_build_grass()
	_build_trees()
	_build_town()
	_build_shrine()
	_build_player()
	_build_monsters()
	player.position = Vector3(0, 0, 80)
	apply_preset(editor_preset)
	_ensure_editor_cam.call_deferred()

## A saved preview camera at the game's angle: select "EditorCam" in the Scene dock
## and tick "Preview" in the 3D view to look through it (the map is far from origin).
func _ensure_editor_cam() -> void:
	var root := get_tree().edited_scene_root
	if root == self and get_node_or_null("EditorCam") == null:
		var ec := Camera3D.new()
		ec.name = "EditorCam"
		ec.fov = 40.0
		ec.far = 160.0
		ec.rotation_degrees = Vector3(-60, 0, 0)
		ec.position = Vector3(0, 0, 78.8) + Vector3(0, sin(deg_to_rad(60.0)), cos(deg_to_rad(60.0))) * 25.0
		add_child(ec)
		ec.owner = root

# ---------------------------------------------------------------------------
# Lighting presets
# ---------------------------------------------------------------------------
func _build_environment() -> void:
	env = Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.tonemap_mode = Environment.TONE_MAPPER_ACES
	env.ssao_enabled = true
	env.ssao_radius = 1.4
	env.ssao_intensity = 2.2
	env.ssao_power = 1.6
	env.glow_enabled = true
	env.glow_blend_mode = Environment.GLOW_BLEND_MODE_SOFTLIGHT
	env.glow_intensity = 0.9
	env.glow_bloom = 0.08
	env.fog_enabled = true
	env.volumetric_fog_enabled = true
	env.volumetric_fog_length = 70.0
	env.volumetric_fog_anisotropy = 0.5
	env.adjustment_enabled = true
	var we := WorldEnvironment.new()
	we.environment = env
	add_child(we)
	sun = DirectionalLight3D.new()
	sun.shadow_enabled = true
	sun.light_angular_distance = 2.0
	sun.directional_shadow_max_distance = 70.0
	sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_2_SPLITS
	sun.rotation_degrees = Vector3(-55, -35, 0)
	add_child(sun)

func apply_preset(name: String) -> void:
	var night := name == "night"
	var dusk := name == "dusk"
	if name == "day":
		sun.light_color = Color(1.0, 0.93, 0.8)
		sun.light_energy = 1.45
		env.background_color = Color(0.55, 0.7, 0.78)
		env.ambient_light_color = Color(0.55, 0.7, 0.82)
		env.ambient_light_energy = 0.38
		env.fog_light_color = Color(0.62, 0.74, 0.8)
		env.fog_density = 0.004
		env.volumetric_fog_density = 0.006
		env.volumetric_fog_albedo = Color(0.9, 0.95, 1.0)
		env.volumetric_fog_emission = Color(0.0, 0.0, 0.0)
		env.adjustment_contrast = 1.1
		env.adjustment_saturation = 1.15
		env.tonemap_exposure = 0.95
		player_light.light_energy = 0.6
		if post_mat:
			post_mat.set_shader_parameter("vignette", 0.35)
			post_mat.set_shader_parameter("fow_dark", 0.55)
	else:
		sun.light_color = Color(0.55, 0.78, 0.85) if dusk else Color(0.45, 0.6, 0.85)
		sun.light_energy = 0.55 if dusk else 0.3
		env.background_color = Color(0.03, 0.08, 0.08) if dusk else Color(0.02, 0.04, 0.06)
		env.ambient_light_color = Color(0.24, 0.46, 0.44) if dusk else Color(0.18, 0.28, 0.4)
		env.ambient_light_energy = 0.85 if dusk else 0.6
		env.fog_light_color = Color(0.12, 0.3, 0.28) if dusk else Color(0.06, 0.12, 0.18)
		env.fog_density = 0.012 if dusk else 0.018
		env.volumetric_fog_density = 0.02 if dusk else 0.03
		env.volumetric_fog_albedo = Color(0.55, 0.85, 0.8) if dusk else Color(0.5, 0.65, 0.85)
		env.volumetric_fog_emission = Color(0.02, 0.07, 0.06) if dusk else Color(0.01, 0.02, 0.04)
		env.adjustment_contrast = 1.12
		env.adjustment_saturation = 0.9
		env.tonemap_exposure = 1.35 if dusk else 1.4
		player_light.light_energy = 2.4 if dusk else 3.0
		if post_mat:
			post_mat.set_shader_parameter("vignette", 0.55 if dusk else 0.65)
			post_mat.set_shader_parameter("fow_dark", 0.55 if dusk else 0.42)
	for l in lamp_lights:
		l.light_energy = 0.4 if name == "day" else 2.2
	if rain:
		rain.emitting = night
		motes.emitting = not (name == "day")
	if hint:
		hint.text = "Right-click: move   Wheel: zoom   1 Day · 2 Dusk · 3 Night+rain   V fog of war (%s)   [%s]" % ["on" if fow else "off", name]

# ---------------------------------------------------------------------------
# Ground, grass, trees
# ---------------------------------------------------------------------------
func _area_params(m: ShaderMaterial) -> void:
	m.set_shader_parameter("mat_tex", mat_tex)
	m.set_shader_parameter("macro_tex", macro_tex)
	m.set_shader_parameter("area_origin", Layout.ORIGIN)
	m.set_shader_parameter("area_size", Vector2(Layout.W, Layout.H))

func _build_ground() -> void:
	var mi := MeshInstance3D.new()
	var pm := PlaneMesh.new()
	pm.size = Vector2(Layout.W + 30, Layout.H + 30)
	mi.mesh = pm
	var m := ShaderMaterial.new()
	m.shader = GROUND_SH
	_area_params(m)
	m.set_shader_parameter("town", L.TOWN + Vector2(0, 2))
	mi.material_override = m
	mi.position = Vector3(Layout.ORIGIN.x + Layout.W * 0.5, 0, Layout.ORIGIN.y + Layout.H * 0.5)
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(mi)

func _clump_mesh(blades: int, seed: int) -> ArrayMesh:
	var rng := RandomNumberGenerator.new(); rng.seed = seed
	var v := PackedVector3Array(); var nrm := PackedVector3Array(); var uv := PackedVector2Array(); var idx := PackedInt32Array()
	const SEG := 4
	for b in range(blades):
		var ox := rng.randf_range(-0.25, 0.25); var oz := rng.randf_range(-0.25, 0.25)
		var rot := rng.randf() * TAU; var lean := 0.15 + rng.randf() * 0.3
		var h := 0.65 + rng.randf() * 0.45; var w := 0.055 + rng.randf() * 0.03
		var cx := cos(rot); var sx := sin(rot)
		var lx := cos(rot + 1.3) * lean; var lz := sin(rot + 1.3) * lean
		var base := v.size()
		for i in range(SEG + 1):
			var t := float(i) / SEG
			var half := w * pow(1.0 - t, 0.9)
			var bend := t * t
			var p := Vector3(ox + lx * bend, t * h, oz + lz * bend)
			if i < SEG:
				v.append(p - Vector3(cx, 0, sx) * half); v.append(p + Vector3(cx, 0, sx) * half)
				uv.append(Vector2(0, t)); uv.append(Vector2(1, t))
				nrm.append(Vector3.UP); nrm.append(Vector3.UP)
			else:
				v.append(p); uv.append(Vector2(0.5, 1.0)); nrm.append(Vector3.UP)
		for i in range(SEG - 1):
			var l := base + i * 2
			idx.append_array([l, l + 2, l + 1, l + 1, l + 2, l + 3])
		var last := base + (SEG - 1) * 2
		idx.append_array([last, base + SEG * 2, last + 1])
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = v; arr[Mesh.ARRAY_NORMAL] = nrm; arr[Mesh.ARRAY_TEX_UV] = uv; arr[Mesh.ARRAY_INDEX] = idx
	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	return mesh

func _grass_material(root_mul: float, tip_mul: float, backlight: float) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = GRASS_SH
	_area_params(m)
	m.set_shader_parameter("root_mul", root_mul)
	m.set_shader_parameter("tip_mul", tip_mul)
	m.set_shader_parameter("backlight", backlight)
	grass_mats.append(m)
	return m

var flora

func _build_grass() -> void:
	if args.has("nograss"):
		return
	flora = Flora.new(self, L, mat_tex, macro_tex)
	flora.build()
	grass_mats = flora.grass_mats

func _build_grass_legacy() -> void:
	var rng := RandomNumberGenerator.new(); rng.seed = 501
	var normal_xf: Array = []
	var brush_xf: Array = []
	var stone_near := func(p: Vector2) -> bool: return p.distance_to(L.TOWN + Vector2(0, 2)) < 11.5 or p.distance_to(L.SHRINE) < 3.2
	for z in range(Layout.H):
		for x in range(Layout.W):
			var i := z * Layout.W + x
			if L.walk[i] == 0:
				continue
			var c := L.cell_center(x, z)
			if stone_near.call(c):
				continue
			var br := L.brush[i] > 0
			var dirt := L.trail[i]
			var nf := 8.0 if br else 4.0 * (1.0 - minf(1.0, dirt * 1.4))
			var count := int(nf) + (1 if rng.randf() < nf - floor(nf) else 0)
			for k in range(count):
				var px := c.x + rng.randf_range(-0.5, 0.5); var pz := c.y + rng.randf_range(-0.5, 0.5)
				var h := (1.3 if br else 0.44 * (1.0 - dirt * 0.6)) * rng.randf_range(0.7, 1.3)
				var s := rng.randf_range(1.3, 1.7) if br else rng.randf_range(0.9, 1.3)
				var basis := Basis(Vector3.UP, rng.randf() * TAU).scaled(Vector3(s, h, s))
				(brush_xf if br else normal_xf).append(Transform3D(basis, Vector3(px, 0, pz)))
	_add_multimesh(_clump_mesh(5, 7), _grass_material(0.6, 1.12, 0.35), normal_xf, false)
	_add_multimesh(_clump_mesh(9, 11), _grass_material(0.3, 0.7, 0.18), brush_xf, false)

func _add_multimesh(mesh: Mesh, mat: Material, xfs: Array, shadows: bool, colors: Array = []) -> MultiMeshInstance3D:
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.use_colors = colors.size() > 0
	mm.mesh = mesh
	mm.instance_count = xfs.size()
	for i in range(xfs.size()):
		mm.set_instance_transform(i, xfs[i])
		if colors.size() > 0:
			mm.set_instance_color(i, colors[i])
	var mmi := MultiMeshInstance3D.new()
	mmi.multimesh = mm
	mmi.material_override = mat
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if shadows else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(mmi)
	return mmi

## Builds one mesh from primitive parts with per-vertex colours.
## Foliage parts get "cotton ball" normals (bent toward the canopy centre) and alpha = 1.
func _part(prim: PrimitiveMesh, xf: Transform3D, col: Color, leaf: bool, canopy: Vector3, noise: FastNoiseLite, parts: Array) -> void:
	var a := prim.get_mesh_arrays()
	var v: PackedVector3Array = a[Mesh.ARRAY_VERTEX]
	var n: PackedVector3Array = a[Mesh.ARRAY_NORMAL]
	var ii: PackedInt32Array = a[Mesh.ARRAY_INDEX]
	var cols := PackedColorArray()
	var center := xf.origin
	for k in range(v.size()):
		var p := v[k]
		if leaf:
			var d := 1.0 + noise.get_noise_3d(p.x * 1.7 + center.x * 3.0, p.y * 2.1, p.z * 1.7 + center.z * 3.0) * 0.3
			p *= d
		var wp := xf * p
		var nn: Vector3
		if leaf:
			var own := (wp - center).normalized()
			var big := (wp - canopy).normalized()
			nn = (own * 0.4 + big * 0.6 + Vector3(0, 0.25, 0)).normalized()
			var rad: float = prim.get("radius") if prim is SphereMesh else 1.0
			var shade := 0.62 + 0.55 * clampf((p.y / maxf(0.001, rad) + 1.0) * 0.5, 0.0, 1.0)
			cols.append(Color(col.r * shade, col.g * shade, col.b * shade, 1.0))
		else:
			nn = (xf.basis * n[k]).normalized()
			var shade2 := 0.7 + 0.4 * clampf(wp.y / 2.5, 0.0, 1.0)
			cols.append(Color(col.r * shade2, col.g * shade2, col.b * shade2, 0.0))
		v[k] = wp
		n[k] = nn
	parts.append([v, n, cols, ii])

func _merge(parts: Array) -> ArrayMesh:
	var V := PackedVector3Array(); var N := PackedVector3Array(); var C := PackedColorArray(); var I := PackedInt32Array()
	for p in parts:
		var off := V.size()
		V.append_array(p[0]); N.append_array(p[1]); C.append_array(p[2])
		for k in p[3]:
			I.append(k + off)
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = V; arr[Mesh.ARRAY_NORMAL] = N; arr[Mesh.ARRAY_COLOR] = C; arr[Mesh.ARRAY_INDEX] = I
	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	return mesh

func _lin(hex: String) -> Color:
	return Color(hex).srgb_to_linear()

func _tree_mesh(kind: String, leaf: Color, trunk: Color, seed: int) -> ArrayMesh:
	var noise := FastNoiseLite.new(); noise.seed = seed; noise.frequency = 0.6
	var rng := RandomNumberGenerator.new(); rng.seed = seed
	var parts: Array = []
	var tr := CylinderMesh.new(); tr.top_radius = 0.16; tr.bottom_radius = 0.26; tr.height = 1.6; tr.radial_segments = 10
	_part(tr, Transform3D(Basis(), Vector3(0, 0.8, 0)), trunk, false, Vector3.ZERO, noise, parts)
	if kind == "round":
		var cc := Vector3(0, 2.35, 0)
		var blobs := [[1.05, Vector3(0, 2.3, 0)], [0.7, Vector3(0.1, 3.0, 0.1)]]
		for k in range(4):
			var a := k * 1.57 + rng.randf()
			blobs.append([0.7 + rng.randf() * 0.25, Vector3(cos(a) * 0.75, 2.1 + rng.randf() * 0.6, sin(a) * 0.75)])
		for b in blobs:
			var s := SphereMesh.new(); s.radius = b[0]; s.height = b[0] * 1.76; s.radial_segments = 14; s.rings = 8
			_part(s, Transform3D(Basis(), b[1]), leaf, true, cc, noise, parts)
	else:
		for lay in [[1.15, 1.6, 1.4], [0.9, 1.35, 2.15], [0.62, 1.1, 2.85]]:
			var c := CylinderMesh.new(); c.top_radius = 0.0; c.bottom_radius = lay[0]; c.height = lay[1]; c.radial_segments = 12; c.rings = 2
			_part(c, Transform3D(Basis(), Vector3(0, lay[2], 0)), leaf, true, Vector3(0, 2.3, 0), noise, parts)
	return _merge(parts)

## Genshin-style card trees (see trees.gd). --notrees hides them, --oldtrees shows the blob trees.
func _build_trees() -> void:
	if args.has("notrees"):
		return
	if args.has("oldtrees"):
		_build_trees_old()
		return
	var T := Trees.new()
	var bark := T.bark_material()
	var broad := T.leaf_material(Color("17342a"), Color("3a7a2a"), Color("c6dc6a"))
	var pine := T.leaf_material(Color("16302a"), Color("2c5e36"), Color("a6c86c"))
	leaf_mats = [broad, pine]
	var meshes := [T.broadleaf_mesh(broad, bark, 11), T.broadleaf_mesh(broad, bark, 12), T.broadleaf_mesh(broad, bark, 13), T.pine_mesh(pine, bark, 21), T.pine_mesh(pine, bark, 22)]
	var lists := [[], [], [], [], []]
	var rng := RandomNumberGenerator.new(); rng.seed = 99
	for z in range(Layout.H):
		for x in range(Layout.W):
			var i := z * Layout.W + x
			if L.walk[i] == 1:
				continue
			var c := L.cell_center(x, z)
			if c.distance_to(L.FOUNTAIN) < 2.5 or L._near_house(c) or c.distance_to(L.SHRINE) < 1.6:
				continue
			var d := L.dist_walk[i]
			# dense along the walkable edge, sparse (and bigger) deep in the forest
			var prob := 0.34 if d <= 2 else (0.14 if d <= 5 else 0.04)
			if rng.randf() > prob:
				continue
			var k := rng.randi() % 5 if rng.randf() < 0.35 else rng.randi() % 3
			var s := rng.randf_range(0.85, 1.25) * (1.3 if d > 5 else 1.0)
			var xf := Transform3D(Basis(Vector3.UP, rng.randf() * TAU).scaled(Vector3(s, s * rng.randf_range(0.92, 1.12), s)), Vector3(c.x + rng.randf_range(-0.4, 0.4), 0, c.y + rng.randf_range(-0.4, 0.4)))
			lists[k].append(xf)
	for k in range(5):
		var mmi := _add_multimesh(meshes[k], null, lists[k], true)
		mmi.material_override = null

func _build_trees_old() -> void:
	var rng := RandomNumberGenerator.new(); rng.seed = 99
	var kinds := [
		_tree_mesh("round", _lin("3e8a2a"), _lin("4e3420"), 1),
		_tree_mesh("round", _lin("2f7a26"), _lin("4e3420"), 2),
		_tree_mesh("pine", _lin("286a20"), _lin("3e2c1c"), 3),
		_tree_mesh("pine", _lin("2f7a26"), _lin("3e2c1c"), 4),
	]
	var lists := [[], [], [], []]
	var cols := [[], [], [], []]
	for z in range(Layout.H):
		for x in range(Layout.W):
			var i := z * Layout.W + x
			if L.walk[i] == 1:
				continue
			var c := L.cell_center(x, z)
			if c.distance_to(L.FOUNTAIN) < 2.5 or L._near_house(c) or c.distance_to(L.SHRINE) < 1.6:
				continue
			var d := L.dist_walk[i]
			var prob := 0.42 if d <= 2 else (0.22 if d <= 6 else 0.08)
			if rng.randf() > prob:
				continue
			var k := rng.randi() % 4
			var s := rng.randf_range(0.85, 1.3) * (1.35 if d > 6 else 1.0)
			var xf := Transform3D(Basis(Vector3.UP, rng.randf() * TAU).scaled(Vector3(s, s * rng.randf_range(0.9, 1.15), s)), Vector3(c.x + rng.randf_range(-0.4, 0.4), 0, c.y + rng.randf_range(-0.4, 0.4)))
			lists[k].append(xf)
			var t := rng.randf_range(0.88, 1.12)
			cols[k].append(Color(t, t, t, 1.0))
	var m := ShaderMaterial.new()
	m.shader = FOLIAGE_SH
	for k in range(4):
		_add_multimesh(kinds[k], m, lists[k], true, cols[k])

# ---------------------------------------------------------------------------
# Town, shrine
# ---------------------------------------------------------------------------
func _std(col: Color, rough := 0.85, emit := Color.BLACK, emit_e := 0.0) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = col
	m.roughness = rough
	if emit_e > 0.0:
		m.emission_enabled = true
		m.emission = emit
		m.emission_energy_multiplier = emit_e
	return m

func _mesh(mesh: Mesh, mat: Material, pos: Vector3, parent: Node = null) -> MeshInstance3D:
	if parent == null:
		parent = self
	var mi := MeshInstance3D.new()
	mi.mesh = mesh
	mi.material_override = mat
	mi.position = pos
	parent.add_child(mi)
	return mi

func _build_town() -> void:
	var walls := [_std(Color("e8dcc0")), _std(Color("dccbaa")), _std(Color("d0c09e"))]
	var roofs := [_std(Color("8a3426")), _std(Color("38507e")), _std(Color("6a4426"))]
	var wood := _std(Color("5a3c22"))
	for h in L.houses:
		var g := Node3D.new()
		g.position = Vector3(h[0].x, 0, h[0].y)
		g.rotation.y = h[1]
		add_child(g)
		var b := BoxMesh.new(); b.size = Vector3(3.2, 2.4, 2.8)
		_mesh(b, walls[h[2] % 3], Vector3(0, 1.2, 0), g)
		var r := PrismMesh.new(); r.size = Vector3(3.8, 1.6, 3.2)
		_mesh(r, roofs[h[2] % 3], Vector3(0, 3.2, 0), g)
		var d := BoxMesh.new(); d.size = Vector3(0.8, 1.3, 0.1)
		_mesh(d, wood, Vector3(0, 0.65, 1.42), g)
		var w := BoxMesh.new(); w.size = Vector3(0.6, 0.5, 0.08)
		_mesh(w, _std(Color(1, 0.8, 0.45), 0.5, Color(1.0, 0.7, 0.35), 3.0), Vector3(0.95, 1.5, 1.42), g)
	# fountain
	var f := Vector3(L.FOUNTAIN.x, 0, L.FOUNTAIN.y)
	var stone := _std(Color("b8b0a0"))
	var c1 := CylinderMesh.new(); c1.top_radius = 2.0; c1.bottom_radius = 2.2; c1.height = 0.6; c1.radial_segments = 32
	_mesh(c1, stone, f + Vector3(0, 0.3, 0))
	var wtr := CylinderMesh.new(); wtr.top_radius = 1.75; wtr.bottom_radius = 1.75; wtr.height = 0.1; wtr.radial_segments = 32
	_mesh(wtr, _std(Color(0.25, 0.6, 0.7), 0.05, Color(0.1, 0.5, 0.6), 0.8), f + Vector3(0, 0.58, 0))
	var col := CylinderMesh.new(); col.top_radius = 0.35; col.bottom_radius = 0.45; col.height = 2.6; col.radial_segments = 16
	_mesh(col, stone, f + Vector3(0, 1.6, 0))
	var bowl := CylinderMesh.new(); bowl.top_radius = 0.9; bowl.bottom_radius = 0.5; bowl.height = 0.35; bowl.radial_segments = 24
	_mesh(bowl, stone, f + Vector3(0, 2.8, 0))
	var cr := SphereMesh.new(); cr.radius = 0.3; cr.height = 0.9
	_mesh(cr, _std(Color(1, 0.85, 0.55), 0.3, Color(1.0, 0.7, 0.3), 4.0), f + Vector3(0, 3.4, 0))
	var fl := OmniLight3D.new(); fl.position = f + Vector3(0, 3.6, 0); fl.light_color = Color(1.0, 0.75, 0.45); fl.omni_range = 11.0; fl.light_energy = 1.8; fl.shadow_enabled = true
	add_child(fl)
	lamp_lights.append(fl)
	# lamp posts
	for lp in L.lamps:
		var p := Vector3(lp.x, 0, lp.y)
		var post := CylinderMesh.new(); post.top_radius = 0.07; post.bottom_radius = 0.09; post.height = 2.6
		_mesh(post, wood, p + Vector3(0, 1.3, 0))
		var lan := SphereMesh.new(); lan.radius = 0.2; lan.height = 0.4
		_mesh(lan, _std(Color(1, 0.8, 0.5), 0.5, Color(1.0, 0.65, 0.3), 5.0), p + Vector3(0, 2.7, 0))
		var ll := OmniLight3D.new(); ll.position = p + Vector3(0, 2.8, 0); ll.light_color = Color(1.0, 0.7, 0.4); ll.omni_range = 7.0; ll.light_energy = 2.2
		add_child(ll)
		lamp_lights.append(ll)

func _build_shrine() -> void:
	var s := Vector3(L.SHRINE.x, 0, L.SHRINE.y)
	var stone := _std(Color("8a8478"))
	var base := CylinderMesh.new(); base.top_radius = 0.9; base.bottom_radius = 1.1; base.height = 0.4; base.radial_segments = 16
	_mesh(base, stone, s + Vector3(0, 0.2, 0))
	var ped := CylinderMesh.new(); ped.top_radius = 0.5; ped.bottom_radius = 0.65; ped.height = 1.1; ped.radial_segments = 12
	_mesh(ped, stone, s + Vector3(0, 0.95, 0))
	var cr := SphereMesh.new(); cr.radius = 0.32; cr.height = 1.0; cr.radial_segments = 6; cr.rings = 3
	_mesh(cr, _std(Color(1, 0.85, 0.55), 0.3, Color(1.0, 0.65, 0.25), 5.0), s + Vector3(0, 2.1, 0))
	var l := OmniLight3D.new(); l.position = s + Vector3(0, 2.2, 0); l.light_color = Color(1.0, 0.7, 0.35); l.omni_range = 9.0; l.light_energy = 2.0; l.shadow_enabled = true
	add_child(l)
	lamp_lights.append(l)

# ---------------------------------------------------------------------------
# Champion + monsters
# ---------------------------------------------------------------------------
func _build_player() -> void:
	player = Node3D.new()
	add_child(player)
	var body := Node3D.new(); body.name = "Body"; player.add_child(body)
	var armor := _std(Color("2c3c5e"), 0.6)
	var gold := _std(Color("c9a14a"), 0.35)
	var skin := _std(Color("e0b48c"))
	var cape := _std(Color("1a4a8a"))
	var legs := CapsuleMesh.new(); legs.radius = 0.2; legs.height = 1.0
	_mesh(legs, _std(Color("1b2438")), Vector3(0, 0.55, 0), body)
	var torso := CapsuleMesh.new(); torso.radius = 0.3; torso.height = 0.9
	_mesh(torso, armor, Vector3(0, 1.25, 0), body)
	for sx in [-1, 1]:
		var pd := SphereMesh.new(); pd.radius = 0.17; pd.height = 0.3
		_mesh(pd, gold, Vector3(sx * 0.32, 1.55, 0), body)
	var head := SphereMesh.new(); head.radius = 0.19; head.height = 0.38
	_mesh(head, skin, Vector3(0, 1.86, 0), body)
	var hair := SphereMesh.new(); hair.radius = 0.2; hair.height = 0.28
	_mesh(hair, _std(Color("3a2a20")), Vector3(0, 1.95, -0.03), body)
	var cp := BoxMesh.new(); cp.size = Vector3(0.5, 1.0, 0.05)
	var cpm := _mesh(cp, cape, Vector3(0, 1.1, -0.27), body); cpm.rotation.x = 0.12
	var shaft := CylinderMesh.new(); shaft.top_radius = 0.04; shaft.bottom_radius = 0.04; shaft.height = 1.5
	var sh := _mesh(shaft, _std(Color("6b4a2e")), Vector3(0.42, 1.0, 0.15), body); sh.rotation.x = -0.3
	var hh := BoxMesh.new(); hh.size = Vector3(0.45, 0.28, 0.3)
	_mesh(hh, _std(Color("5a6474"), 0.45), Vector3(0.42, 1.72, 0.37), body)
	var core := BoxMesh.new(); core.size = Vector3(0.12, 0.2, 0.32)
	_mesh(core, _std(Color(0.5, 0.8, 1.0), 0.3, Color(0.35, 0.7, 1.0), 1.6), Vector3(0.42, 1.72, 0.37), body)
	# champion meshes live on render layer 2 so his own lantern doesn't shadow him
	for c in body.get_children():
		if c is MeshInstance3D:
			c.layers = 2
	# the hero's light source: a warm lantern glow that carves a pool of light in the dark
	player_light = OmniLight3D.new()
	player_light.position = Vector3(-0.25, 2.7, 0.15)
	player_light.light_color = Color(1.0, 0.76, 0.48)
	player_light.omni_range = 8.5
	player_light.omni_attenuation = 1.2
	player_light.shadow_enabled = true
	player_light.shadow_caster_mask = 0xFFFFFFFF & ~2
	player_light.light_volumetric_fog_energy = 1.4
	player.add_child(player_light)

func _gloomling(pos: Vector2, home_brush: bool) -> Node3D:
	var m := Node3D.new()
	m.position = Vector3(pos.x, 0, pos.y)
	add_child(m)
	var skin := _std(Color("3b2a4a"))
	var b := SphereMesh.new(); b.radius = 0.34; b.height = 0.58
	_mesh(b, skin, Vector3(0, 0.6, 0), m)
	var hd := SphereMesh.new(); hd.radius = 0.27; hd.height = 0.5
	_mesh(hd, skin, Vector3(0, 0.92, 0.18), m)
	for sx in [-1, 1]:
		var e := SphereMesh.new(); e.radius = 0.055; e.height = 0.11
		_mesh(e, _std(Color(1, 0.9, 0.3), 0.5, Color(1.0, 0.85, 0.2), 8.0), Vector3(sx * 0.1, 0.95, 0.4), m)
		var ear := CylinderMesh.new(); ear.top_radius = 0.0; ear.bottom_radius = 0.07; ear.height = 0.28
		var em := _mesh(ear, skin, Vector3(sx * 0.2, 1.12, 0.16), m); em.rotation.z = -sx * 0.6
	monsters.append({"node": m, "home": pos, "brush": home_brush, "wander": Vector2.ZERO, "t": randf() * 3.0, "state": "idle"})
	return m

func _build_monsters() -> void:
	_gloomling(Vector2(0.7, 65.0), false)
	_gloomling(Vector2(-2.6, 67.0), false)
	_gloomling(Vector2(6.4, 61.5), true)   # lurking in the tall grass at the camp
	_gloomling(Vector2(-3.6, 75.6), true)  # ambusher in the trail brush

# ---------------------------------------------------------------------------
# Camera, vision, particles, UI
# ---------------------------------------------------------------------------
func _build_camera() -> void:
	cam = Camera3D.new()
	cam.fov = 40.0
	cam.far = 160.0
	add_child(cam)
	cam.current = true # the saved EditorCam is only for the editor preview
	# full-screen post pass (fog of war + vignette) parented to the camera
	var q := MeshInstance3D.new()
	var qm := QuadMesh.new(); qm.size = Vector2(2, 2)
	q.mesh = qm
	post_mat = ShaderMaterial.new()
	post_mat.shader = POST_SH
	post_mat.render_priority = -100 # before particles, so rain/motes stay on top
	post_mat.set_shader_parameter("area_origin", Layout.ORIGIN)
	post_mat.set_shader_parameter("area_size", Vector2(Layout.W, Layout.H))
	q.material_override = post_mat
	q.extra_cull_margin = 16384.0
	q.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	cam.add_child(q)

func _build_vision() -> void:
	vision.resize(Layout.W * Layout.H)
	vision.fill(0.0)
	vision_img = Image.create_empty(Layout.W, Layout.H, false, Image.FORMAT_L8)
	vision_tex = ImageTexture.create_from_image(vision_img)
	post_mat.set_shader_parameter("vision_tex", vision_tex)

func _los(a: Vector2, b: Vector2) -> bool:
	var d := a.distance_to(b)
	var steps := int(ceil(d / 0.45))
	for s in range(1, steps):
		var p := a.lerp(b, float(s) / steps)
		if not L.walkable(p.x, p.y):
			return false
	return true

## LoL-style vision: what your champion can see (walls block sight lines).
## Terrain outside it is dimmed; monsters outside it are hidden, and monsters in
## tall grass stay hidden unless you're in the same grass or right next to them.
func _update_vision(dt: float, instant := false) -> void:
	var pp := Vector2(player.position.x, player.position.z)
	const R := 11.5
	var data := PackedByteArray(); data.resize(Layout.W * Layout.H)
	var k := 1.0 if instant else clampf(dt * 6.0, 0.0, 1.0)
	for z in range(Layout.H):
		for x in range(Layout.W):
			var i := z * Layout.W + x
			var c := L.cell_center(x, z)
			var tgt := 0.0
			var d := c.distance_to(pp)
			if d < R:
				var edge := clampf((R - d) / 2.0, 0.0, 1.0)
				# walls are visible from the front but stop sight behind them
				var to := c
				if L.walk[i] == 0:
					to = c + (pp - c).normalized() * 0.9
				tgt = edge if (d < 1.5 or _los(pp, to)) else 0.0
			vision[i] = lerpf(vision[i], tgt, k)
			data[i] = int(vision[i] * 255.0)
	vision_img.set_data(Layout.W, Layout.H, false, Image.FORMAT_L8, data)
	vision_tex.update(vision_img)

func _monster_visible(m: Dictionary) -> bool:
	if not fow:
		return true
	var n: Node3D = m["node"]
	var mp := Vector2(n.position.x, n.position.z)
	var pp := Vector2(player.position.x, player.position.z)
	var i := L.idx(mp.x, mp.y)
	if i < 0 or vision[i] < 0.5:
		return false
	var b := L.brush_at(mp.x, mp.y)
	if b > 0 and b != L.brush_at(pp.x, pp.y) and mp.distance_to(pp) > 1.8:
		return false
	return true

func _build_particles() -> void:
	# fireflies / drifting light motes
	motes = GPUParticles3D.new()
	motes.amount = 90
	motes.lifetime = 6.0
	motes.preprocess = 6.0
	var pm := ParticleProcessMaterial.new()
	pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	pm.emission_box_extents = Vector3(18, 1.5, 13)
	pm.gravity = Vector3(0, 0.05, 0)
	pm.initial_velocity_min = 0.05; pm.initial_velocity_max = 0.3
	pm.direction = Vector3(0, 1, 0); pm.spread = 180.0
	pm.turbulence_enabled = true
	pm.turbulence_noise_strength = 0.6
	pm.scale_min = 0.6; pm.scale_max = 1.2
	var alpha := Gradient.new()
	alpha.offsets = PackedFloat32Array([0.0, 0.3, 0.7, 1.0])
	alpha.colors = PackedColorArray([Color(1, 1, 1, 0), Color(1, 1, 1, 1), Color(1, 1, 1, 1), Color(1, 1, 1, 0)])
	var gt := GradientTexture1D.new(); gt.gradient = alpha
	pm.color_ramp = gt
	motes.process_material = pm
	var q := QuadMesh.new(); q.size = Vector2(0.09, 0.09)
	var qm := StandardMaterial3D.new()
	qm.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	qm.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	qm.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	qm.vertex_color_use_as_albedo = true
	qm.albedo_color = Color(0.75, 1.0, 0.7)
	qm.emission_enabled = true; qm.emission = Color(0.6, 1.0, 0.6); qm.emission_energy_multiplier = 4.0
	q.material = qm
	motes.draw_pass_1 = q
	motes.visibility_aabb = AABB(Vector3(-25, -5, -20), Vector3(50, 15, 40))
	add_child(motes)
	# rain
	rain = GPUParticles3D.new()
	rain.amount = 1400
	rain.lifetime = 0.9
	var rp := ParticleProcessMaterial.new()
	rp.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	rp.emission_box_extents = Vector3(22, 0.5, 16)
	rp.direction = Vector3(0.15, -1, 0.05); rp.spread = 3.0
	rp.initial_velocity_min = 16.0; rp.initial_velocity_max = 20.0
	rp.gravity = Vector3(0, -9, 0)
	rain.process_material = rp
	var rq := QuadMesh.new(); rq.size = Vector2(0.025, 0.7)
	var rm := StandardMaterial3D.new()
	rm.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	rm.billboard_mode = BaseMaterial3D.BILLBOARD_FIXED_Y
	rm.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	rm.albedo_color = Color(0.7, 0.85, 0.9, 0.35)
	rq.material = rm
	rain.draw_pass_1 = rq
	rain.visibility_aabb = AABB(Vector3(-25, -20, -20), Vector3(50, 30, 40))
	rain.emitting = false
	add_child(rain)

func _build_ui() -> void:
	var cl := CanvasLayer.new()
	add_child(cl)
	hint = Label.new()
	hint.position = Vector2(16, 12)
	hint.add_theme_color_override("font_color", Color(0.95, 0.9, 0.78))
	hint.add_theme_color_override("font_outline_color", Color(0, 0, 0))
	hint.add_theme_constant_override("outline_size", 6)
	cl.add_child(hint)

func _set_fow(on: bool) -> void:
	fow = on
	post_mat.set_shader_parameter("fow_enabled", on)

# ---------------------------------------------------------------------------
# Loop
# ---------------------------------------------------------------------------
func _ground_point(screen: Vector2) -> Variant:
	var from := cam.project_ray_origin(screen)
	var dir := cam.project_ray_normal(screen)
	return Plane(Vector3.UP, 0.0).intersects_ray(from, dir)

func _unhandled_input(e: InputEvent) -> void:
	if Engine.is_editor_hint():
		return
	if e is InputEventMouseButton and e.pressed:
		if e.button_index == MOUSE_BUTTON_WHEEL_UP:
			zoom_target = clampf(zoom_target * 0.9, ZOOM_MIN, ZOOM_MAX)
		elif e.button_index == MOUSE_BUTTON_WHEEL_DOWN:
			zoom_target = clampf(zoom_target / 0.9, ZOOM_MIN, ZOOM_MAX)
	if e is InputEventKey and e.pressed and not e.echo:
		match e.physical_keycode:
			KEY_1: apply_preset("day")
			KEY_2: apply_preset("dusk")
			KEY_3: apply_preset("night")
			KEY_V: _set_fow(not fow)
			KEY_F: # cycle the fps cap (120 / half refresh / uncapped vsync) to compare smoothness
				fps_cap_i = (fps_cap_i + 1) % FPS_CAPS.size()
				Engine.max_fps = _fps_cap()

## A cap that doesn't divide the monitor refresh (120 on 279 Hz) shows frames for an
## uneven 2-3 refreshes: moving detail looks doubled. Half refresh paces evenly.
func _fps_cap() -> int:
	var c: int = FPS_CAPS[fps_cap_i]
	if c == -1:
		c = int(round(DisplayServer.screen_get_refresh_rate() / 2.0))
	return c

func _fps_cap_label() -> String:
	var c := _fps_cap()
	return "off" if c == 0 else str(c)

func _process(dt: float) -> void:
	if Engine.is_editor_hint():
		return
	frame_n += 1
	wind_time += dt
	for lm in leaf_mats:
		lm.set_shader_parameter("wtime", wind_time)
	if Input.is_mouse_button_pressed(MOUSE_BUTTON_RIGHT):
		var gp = _ground_point(get_viewport().get_mouse_position())
		if gp != null:
			target = gp
			moving = true
	# champion movement with wall sliding
	if moving:
		var to := target - player.position
		to.y = 0
		var d := to.length()
		if d < 0.1:
			moving = false
		else:
			var step := minf(d, 4.25 * dt)
			var dir := to / d
			var np := player.position + dir * step
			if L.is_open(np.x, np.z, 0.4):
				player.position = np
			elif L.is_open(np.x, player.position.z, 0.4):
				player.position.x = np.x
			elif L.is_open(player.position.x, np.z, 0.4):
				player.position.z = np.z
			player.rotation.y = lerp_angle(player.rotation.y, atan2(dir.x, dir.z), clampf(dt * 14.0, 0.0, 1.0))
	var body: Node3D = player.get_node("Body")
	body.position.y = (abs(sin(Time.get_ticks_msec() * 0.012)) * 0.05) if moving else sin(Time.get_ticks_msec() * 0.002) * 0.01
	# camera: locked LoL-style angle, smoothly following the champion
	cam_focus = cam_focus.lerp(player.position, clampf(dt * 12.0, 0.0, 1.0)) if frame_n > 2 else player.position
	# League-style 60° camera; mouse wheel zooms smoothly between a close-up and a wider view
	zoom = lerpf(zoom, zoom_target, clampf(dt * 10.0, 0.0, 1.0))
	var focus := cam_focus + Vector3(0, 0, -1.2)
	if args.has("pan"): # debug: slide the camera sideways (units/s) to test motion artefacts
		focus.x += float(args["pan"]) * frame_n / 120.0
	cam.position = focus + Vector3(0, sin(deg_to_rad(60.0)), cos(deg_to_rad(60.0))) * 25.0 * zoom
	cam.look_at(focus, Vector3.UP)
	motes.position = player.position + Vector3(0, 1.5, -2)
	rain.position = player.position + Vector3(0, 12, -2)
	# grass parts around the champion and monsters
	var push: Array = [Vector4(player.position.x, player.position.z, 1.1, 0)]
	# monsters
	var pp := Vector2(player.position.x, player.position.z)
	for m in monsters:
		var n: Node3D = m["node"]
		m["t"] -= dt
		var mp := Vector2(n.position.x, n.position.z)
		if m["brush"] and m["state"] == "idle" and mp.distance_to(pp) < 3.6:
			m["state"] = "ambush" # leaps out of the grass
			m["wander"] = pp
		if m["state"] == "ambush":
			var to2: Vector2 = m["wander"] - mp
			if to2.length() > 1.2:
				var s2 := to2.normalized() * minf(to2.length(), 9.0 * dt)
				n.position += Vector3(s2.x, 0, s2.y)
				n.position.y = sin(clampf(1.0 - to2.length() / 4.0, 0.0, 1.0) * PI) * 0.8
				n.rotation.y = atan2(to2.x, to2.y)
			else:
				n.position.y = 0
				m["state"] = "idle_out"
				m["brush"] = false
				m["home"] = Vector2(n.position.x, n.position.z)
		elif not m["brush"]:
			if m["t"] <= 0.0:
				m["t"] = randf_range(2.5, 6.0)
				m["wander"] = m["home"] + Vector2(randf_range(-1.8, 1.8), randf_range(-1.8, 1.8))
			if m["wander"] != Vector2.ZERO:
				var to3: Vector2 = m["wander"] - mp
				if to3.length() > 0.1:
					var s3 := to3.normalized() * minf(to3.length(), 1.2 * dt)
					n.position += Vector3(s3.x, 0, s3.y)
					n.rotation.y = lerp_angle(n.rotation.y, atan2(to3.x, to3.y), clampf(dt * 6.0, 0.0, 1.0))
		n.visible = _monster_visible(m)
		push.append(Vector4(n.position.x, n.position.z, 0.9, 0))
	while push.size() < 8:
		push.append(Vector4(0, 0, 0, 0))
	var packed := PackedVector4Array(push.slice(0, 8))
	for gm in grass_mats:
		gm.set_shader_parameter("pushers", packed)
	vision_t -= dt
	if vision_t <= 0.0:
		vision_t = 0.05
		_update_vision(0.05, frame_n < 3)
	if hint and frame_n % 15 == 0:
		hint.text = hint.text.split("   FPS")[0] + "   FPS %d   F cap: %s" % [Engine.get_frames_per_second(), _fps_cap_label()]
	if args.has("shot"):
		# --burst=N saves N consecutive frames (_0.._N-1) to check for flicker
		var f0 := int(args.get("frames", "90"))
		var burst := int(args.get("burst", "1"))
		if frame_n >= f0 and frame_n < f0 + burst:
			var p := String(args["shot"])
			if burst > 1:
				p = p.get_basename() + "_%d.png" % (frame_n - f0)
			_save_shot(p, frame_n == f0 + burst - 1)

func _save_shot(path: String, quit := true) -> void:
	await RenderingServer.frame_post_draw
	var vp := get_viewport().get_viewport_rid()
	print("perf gpu_ms=%.2f cpu_ms=%.2f fps=%d" % [RenderingServer.viewport_get_measured_render_time_gpu(vp), RenderingServer.viewport_get_measured_render_time_cpu(vp) + RenderingServer.get_frame_setup_time_cpu(), Engine.get_frames_per_second()])
	for m in monsters:
		print("monster ", m["node"].position, " visible=", m["node"].visible)
	var img := get_viewport().get_texture().get_image()
	var abs_path := ProjectSettings.globalize_path(path)
	DirAccess.make_dir_recursive_absolute(abs_path.get_base_dir())
	img.save_png(abs_path)
	print("saved ", abs_path)
	if quit:
		get_tree().quit()
