@tool
## Procedural ground flora: every plant, flower and stone is a tiny mesh built in
## code, then scattered with clustered placement (flowers grow in small patches
## of one species, tufts gather near edges, pebbles collect along trails).
##   Grass:   carpet · tuft (broad arching leaves) · tall (golden-tipped) · clover · rosette
##   Flowers: daisy · buttercup · lupine · forget-me-not
##   Stones:  round · slab · cluster · mossy boulder
extends RefCounted

const GRASS_SH := preload("res://shaders/grass.gdshader")
const CARD_SH := preload("res://shaders/grass_card.gdshader")
const FLORA_SH := preload("res://shaders/flora.gdshader")
const ATLAS_PATH := "res://assets/grass/grass_basic_atlas.png"
const CHUNK := 12.0

var host: Node3D
var L
var mat_tex: Texture2D
var macro_tex: Texture2D
var grass_mats: Array = []      # receive wind pushers each frame
var rng := RandomNumberGenerator.new()

# mesh builder state
var _v := PackedVector3Array()
var _n := PackedVector3Array()
var _c := PackedColorArray()
var _u := PackedVector2Array()
var _i := PackedInt32Array()

func _init(h: Node3D, layout, mtex: Texture2D, mac: Texture2D) -> void:
	host = h; L = layout; mat_tex = mtex; macro_tex = mac
	rng.seed = 4242

# ---------------------------------------------------------------------------
# Mesh building helpers
# ---------------------------------------------------------------------------
func _begin() -> void:
	_v = PackedVector3Array(); _n = PackedVector3Array(); _c = PackedColorArray(); _u = PackedVector2Array(); _i = PackedInt32Array()

func _commit() -> ArrayMesh:
	var arr := []
	arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = _v; arr[Mesh.ARRAY_NORMAL] = _n; arr[Mesh.ARRAY_COLOR] = _c; arr[Mesh.ARRAY_TEX_UV] = _u; arr[Mesh.ARRAY_INDEX] = _i
	var m := ArrayMesh.new()
	m.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
	return m

func _vert(p: Vector3, n: Vector3, c: Color, h: float, seed: float = 0.0) -> int:
	_v.append(p); _n.append(n.normalized()); _c.append(c); _u.append(Vector2(seed, h))
	return _v.size() - 1

## A soft leaf/blade ribbon. Width swells then tapers to a rounded tip; droop
## makes long leaves arch over like the clumps in a painted meadow.
func _ribbon(base: Vector3, yaw: float, length: float, width: float, droop: float, lean: float, segs: int, tint: Color, max_h: float, profile := 0) -> void:
	var d := Vector3(cos(yaw), 0, sin(yaw))
	var s := Vector3(-sin(yaw), 0, cos(yaw))
	var seed := rng.randf()
	var first := _v.size()
	for k in range(segs + 1):
		var t := float(k) / segs
		var hgt := length * (t - droop * t * t * 0.55)
		var out := length * (lean * t + droop * t * t * 0.65)
		var p := base + d * out + Vector3.UP * hgt
		var w: float
		if profile == 0: # grass blade: wide base, soft taper
			w = width * pow(1.0 - t, 0.75)
		else: # leaf: lanceolate, widest around a third
			w = width * pow(sin(PI * clampf(t * 0.92 + 0.08, 0.0, 1.0)), 0.8)
		var nrm := (Vector3.UP * 0.75 + d * 0.25)
		var hh := clampf(hgt / maxf(0.001, max_h), 0.0, 1.0)
		if k < segs:
			_vert(p - s * w, nrm, tint, hh, seed); _vert(p + s * w, nrm, tint, hh, seed)
		else:
			_vert(p, nrm, tint, hh, seed)
	for k in range(segs - 1):
		var l := first + k * 2
		_i.append_array([l, l + 2, l + 1, l + 1, l + 2, l + 3])
	var last := first + (segs - 1) * 2
	_i.append_array([last, first + segs * 2, last + 1])

## Small flat disc fan (clover leaflet, petal, flower centre).
func _disc(center: Vector3, normal: Vector3, rx: float, ry: float, yaw: float, col: Color, h: float, sides := 7, cup := 0.0) -> void:
	var up := normal.normalized()
	var ax := Vector3(cos(yaw), 0, sin(yaw))
	ax = (ax - up * ax.dot(up)).normalized()
	var ay := up.cross(ax)
	var c0 := _vert(center, up, col, h)
	for k in range(sides):
		var a := TAU * k / sides
		var p := center + ax * cos(a) * rx + ay * sin(a) * ry + up * cup
		_vert(p, up + (ax * cos(a) + ay * sin(a)) * 0.3, col, h)
	for k in range(sides):
		_i.append_array([c0, c0 + 1 + k, c0 + 1 + (k + 1) % sides])

## Low-poly UV sphere with smooth (spherical) normals; `shade` darkens underneath.
func _blob(center: Vector3, r: Vector3, col: Color, h: float, segs := 10, rings := 6, noise: FastNoiseLite = null, moss := Color(0, 0, 0, 0)) -> void:
	var first := _v.size()
	for ri in range(rings + 1):
		var phi := PI * ri / rings
		for si in range(segs + 1):
			var th := TAU * si / segs
			var dir := Vector3(sin(phi) * cos(th), cos(phi), sin(phi) * sin(th))
			var disp := 1.0
			if noise:
				disp += noise.get_noise_3dv(dir * 2.0 + center * 3.0) * 0.28
			var p := center + Vector3(dir.x * r.x, dir.y * r.y, dir.z * r.z) * disp
			var shade := 0.62 + 0.45 * clampf(dir.y * 0.5 + 0.5, 0.0, 1.0)
			var cc := col * shade
			if moss.a > 0.0 and noise:
				var m := clampf((dir.y - 0.25) * 2.2 + noise.get_noise_3dv(dir * 4.0 + center) * 0.8, 0.0, 1.0)
				cc = cc.lerp(moss * (0.8 + 0.3 * dir.y), m * moss.a)
			cc.a = 1.0
			_vert(p, dir + Vector3(0, 0.15, 0), cc, h)
	for ri in range(rings):
		for si in range(segs):
			var a := first + ri * (segs + 1) + si
			var b := a + segs + 1
			_i.append_array([a, b, a + 1, a + 1, b, b + 1])

static func _lin(hex: String) -> Color:
	return Color(hex).srgb_to_linear()

# ---------------------------------------------------------------------------
# Grass types (COLOR = per-blade tint multiplier, UV.y = wind/gradient height)
# ---------------------------------------------------------------------------
func mesh_carpet() -> ArrayMesh:
	_begin()
	for b in range(14):
		var a := rng.randf() * TAU
		var r := sqrt(rng.randf()) * 0.3
		var t := Color(1.0 + rng.randf_range(-0.06, 0.08), 1.0 + rng.randf_range(-0.04, 0.06), 1.0 + rng.randf_range(-0.1, 0.05))
		_ribbon(Vector3(cos(a) * r, 0, sin(a) * r), rng.randf() * TAU, rng.randf_range(0.16, 0.3), rng.randf_range(0.035, 0.05), rng.randf_range(0.15, 0.4), rng.randf_range(0.05, 0.2), 3, t, 0.3)
	return _commit()

func mesh_tuft() -> ArrayMesh:
	_begin()
	var n := rng.randi_range(16, 22)
	for b in range(n):
		var yaw := rng.randf() * TAU
		var t := Color(rng.randf_range(0.95, 1.08), rng.randf_range(1.0, 1.1), rng.randf_range(0.85, 1.0))
		var inner := rng.randf() < 0.4 # upright centre blades, arching outer ones
		_ribbon(Vector3(rng.randf_range(-0.07, 0.07), 0, rng.randf_range(-0.07, 0.07)), yaw, rng.randf_range(0.55, 0.85) if inner else rng.randf_range(0.4, 0.7), rng.randf_range(0.035, 0.05), rng.randf_range(0.1, 0.25) if inner else rng.randf_range(0.3, 0.5), rng.randf_range(0.04, 0.12) if inner else rng.randf_range(0.15, 0.28), 6, t, 0.8)
	return _commit()

func mesh_tall() -> ArrayMesh:
	_begin()
	for b in range(7):
		var a := rng.randf() * TAU
		var t := Color(rng.randf_range(1.1, 1.3), rng.randf_range(1.05, 1.18), rng.randf_range(0.6, 0.75)) # golden tips
		_ribbon(Vector3(cos(a) * 0.08, 0, sin(a) * 0.08), a + rng.randf_range(-0.5, 0.5), rng.randf_range(0.85, 1.25), rng.randf_range(0.025, 0.035), rng.randf_range(0.2, 0.4), rng.randf_range(0.05, 0.15), 5, t, 1.2)
	return _commit()

func mesh_clover() -> ArrayMesh:
	_begin()
	var leaf := Color(0.9, 1.15, 0.85)
	for st in range(rng.randi_range(6, 9)):
		var a := rng.randf() * TAU
		var base := Vector3(cos(a), 0, sin(a)) * rng.randf_range(0.0, 0.18)
		var top := base + Vector3(0, rng.randf_range(0.07, 0.14), 0)
		_ribbon(base, a, top.y, 0.008, 0.0, 0.0, 1, leaf * 0.8, 0.15)
		var yaw0 := rng.randf() * TAU
		for k in range(3):
			var ly := yaw0 + TAU * k / 3.0
			var off := Vector3(cos(ly), 0, sin(ly)) * 0.04
			_disc(top + off, Vector3(cos(ly) * 0.3, 1, sin(ly) * 0.3), 0.045, 0.038, ly, leaf * rng.randf_range(0.9, 1.1), 0.5, 8, -0.008)
	return _commit()

func mesh_rosette() -> ArrayMesh:
	_begin()
	var n := rng.randi_range(5, 7)
	for b in range(n):
		var yaw := TAU * b / n + rng.randf_range(-0.2, 0.2)
		var t := Color(0.85, 1.1, 0.95)
		_ribbon(Vector3.ZERO, yaw, rng.randf_range(0.22, 0.32), rng.randf_range(0.06, 0.08), 0.9, 0.55, 5, t, 0.15, 1)
	return _commit()

# ---------------------------------------------------------------------------
# Flowers (COLOR = actual colour)
# ---------------------------------------------------------------------------
func mesh_daisy() -> ArrayMesh:
	_begin()
	var stem := _lin("4f7a32")
	for f in range(3):
		var base := Vector3(rng.randf_range(-0.1, 0.1), 0, rng.randf_range(-0.1, 0.1))
		var h := rng.randf_range(0.16, 0.26)
		_ribbon(base, rng.randf() * TAU, h, 0.008, 0.1, 0.05, 2, stem, 0.3)
		var top := base + Vector3(0, h, 0)
		for p in range(8):
			var a := TAU * p / 8.0
			_disc(top + Vector3(cos(a), 0, sin(a)) * 0.028, Vector3(0, 1, 0), 0.026, 0.009, a, _lin("f4efe2") * rng.randf_range(0.92, 1.0), 1.0, 5)
		_disc(top + Vector3(0, 0.004, 0), Vector3.UP, 0.014, 0.014, 0.0, _lin("e8b83a"), 1.0, 6)
	return _commit()

func mesh_buttercup() -> ArrayMesh:
	_begin()
	var stem := _lin("4a7530")
	for f in range(rng.randi_range(2, 4)):
		var base := Vector3(rng.randf_range(-0.12, 0.12), 0, rng.randf_range(-0.12, 0.12))
		var h := rng.randf_range(0.12, 0.22)
		_ribbon(base, rng.randf() * TAU, h, 0.008, 0.15, 0.05, 2, stem, 0.3)
		var top := base + Vector3(0, h, 0)
		for p in range(5):
			var a := TAU * p / 5.0
			_disc(top + Vector3(cos(a), 0.25, sin(a)) * 0.022, Vector3(cos(a) * 0.5, 1, sin(a) * 0.5), 0.022, 0.02, a, _lin("f2c230") * rng.randf_range(0.9, 1.05), 1.0, 6, 0.004)
		_disc(top + Vector3(0, 0.008, 0), Vector3.UP, 0.01, 0.01, 0.0, _lin("c78a1c"), 1.0, 5)
	return _commit()

func mesh_lupine() -> ArrayMesh:
	_begin()
	var stem := _lin("3f6a2e")
	var cols := [_lin("8a6ad0"), _lin("6f58c0"), _lin("a58ae0")]
	for f in range(rng.randi_range(2, 3)):
		var base := Vector3(rng.randf_range(-0.1, 0.1), 0, rng.randf_range(-0.1, 0.1))
		var h := rng.randf_range(0.3, 0.45)
		_ribbon(base, rng.randf() * TAU, h, 0.01, 0.05, 0.0, 3, stem, 0.45)
		for k in range(3):
			var ly := rng.randf() * TAU
			_ribbon(base, ly, 0.12, 0.022, 0.8, 0.4, 3, Color(0.25, 0.45, 0.2), 0.45, 1)
		var c: Color = cols[rng.randi() % 3]
		for k in range(9):
			var t := float(k) / 8.0
			var y := h * (0.45 + t * 0.55)
			var r := 0.028 * (1.0 - t * 0.65)
			var a := k * 2.4
			_blob(base + Vector3(cos(a) * r * 0.6, y, sin(a) * r * 0.6), Vector3(r, r * 0.8, r), c * (0.85 + 0.25 * t), clampf(y / 0.45, 0.0, 1.0), 6, 3)
	return _commit()

func mesh_forgetmenot() -> ArrayMesh:
	_begin()
	var stem := _lin("4a7a36")
	var blue := _lin("6f9ee8")
	for f in range(rng.randi_range(5, 8)):
		var base := Vector3(rng.randf_range(-0.14, 0.14), 0, rng.randf_range(-0.14, 0.14))
		var h := rng.randf_range(0.07, 0.15)
		_ribbon(base, rng.randf() * TAU, h, 0.006, 0.2, 0.1, 2, stem, 0.2)
		var top := base + Vector3(0, h, 0)
		for p in range(5):
			var a := TAU * p / 5.0
			_disc(top + Vector3(cos(a), 0, sin(a)) * 0.011, Vector3.UP, 0.011, 0.01, a, blue * rng.randf_range(0.9, 1.1), 1.0, 5)
		_disc(top + Vector3(0, 0.003, 0), Vector3.UP, 0.005, 0.005, 0.0, _lin("f0d860"), 1.0, 5)
	return _commit()

# ---------------------------------------------------------------------------
# Stones (smooth, softly shaded, moss on top)
# ---------------------------------------------------------------------------
func _stone_noise(seed: int) -> FastNoiseLite:
	var n := FastNoiseLite.new(); n.seed = seed; n.frequency = 0.9
	return n

func mesh_round_stone() -> ArrayMesh:
	_begin()
	_blob(Vector3(0, 0.04, 0), Vector3(0.16, 0.1, 0.13), _lin("8d8f86"), 0.0, 12, 7, _stone_noise(1), Color(_lin("5f7d3a").r, _lin("5f7d3a").g, _lin("5f7d3a").b, 0.55))
	return _commit()

func mesh_slab() -> ArrayMesh:
	_begin()
	_blob(Vector3(0, 0.01, 0), Vector3(0.26, 0.055, 0.19), _lin("7e8078"), 0.0, 12, 6, _stone_noise(2), Color(_lin("617f3c").r, _lin("617f3c").g, _lin("617f3c").b, 0.35))
	return _commit()

func mesh_pebbles() -> ArrayMesh:
	_begin()
	var cols := [_lin("9a988c"), _lin("85877f"), _lin("a7a294"), _lin("7c7a70")]
	for k in range(rng.randi_range(4, 7)):
		var r := rng.randf_range(0.03, 0.065)
		var p := Vector3(rng.randf_range(-0.22, 0.22), r * 0.3, rng.randf_range(-0.22, 0.22))
		_blob(p, Vector3(r, r * 0.6, r * rng.randf_range(0.7, 1.0)), cols[rng.randi() % 4], 0.0, 8, 5, _stone_noise(10 + k))
	return _commit()

func mesh_mossy_rock() -> ArrayMesh:
	_begin()
	_blob(Vector3(0, -0.04, 0), Vector3(0.38, 0.26, 0.32), _lin("767a74"), 0.0, 14, 8, _stone_noise(3), Color(_lin("557535").r, _lin("557535").g, _lin("557535").b, 0.9))
	_blob(Vector3(0.28, -0.02, 0.12), Vector3(0.16, 0.11, 0.14), _lin("7f837a"), 0.0, 10, 6, _stone_noise(4), Color(_lin("557535").r, _lin("557535").g, _lin("557535").b, 0.6))
	return _commit()

# ---------------------------------------------------------------------------
# Materials
# ---------------------------------------------------------------------------
func _area(m: ShaderMaterial) -> void:
	m.set_shader_parameter("mat_tex", mat_tex)
	m.set_shader_parameter("macro_tex", macro_tex)
	m.set_shader_parameter("area_origin", L.ORIGIN)
	m.set_shader_parameter("area_size", Vector2(L.W, L.H))

func grass_mat(root_mul: float, tip_mul: float, backlight: float, tint := Vector3.ONE, wind := 1.0) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = GRASS_SH
	_area(m)
	m.set_shader_parameter("root_mul", root_mul)
	m.set_shader_parameter("tip_mul", tip_mul)
	m.set_shader_parameter("backlight", backlight)
	m.set_shader_parameter("tint", tint)
	m.set_shader_parameter("wind_mul", wind)
	grass_mats.append(m)
	return m

var _atlas: Texture2D
func _card_atlas() -> Texture2D:
	if _atlas == null:
		var img := Image.load_from_file(ProjectSettings.globalize_path(ATLAS_PATH))
		img.generate_mipmaps()
		_atlas = ImageTexture.create_from_image(img)
	return _atlas

func card_mat(base_dark: float, top_light: float, tint := Vector3.ONE, wind := 0.55) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = CARD_SH
	_area(m)
	m.set_shader_parameter("shape_atlas", _card_atlas())
	m.set_shader_parameter("base_dark", base_dark)
	m.set_shader_parameter("top_light", top_light)
	m.set_shader_parameter("tint", tint)
	m.set_shader_parameter("wind", wind)
	grass_mats.append(m)
	return m

## Card quad: 0.4 units, pivot at the bottom edge.
func mesh_card() -> QuadMesh:
	var q := QuadMesh.new()
	q.size = Vector2(0.4, 0.4)
	q.subdivide_width = 2
	q.subdivide_depth = 2
	q.center_offset = Vector3(0, 0.2, 0)
	return q

func flora_mat(sway: float, backlight: float) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = FLORA_SH
	m.set_shader_parameter("sway", sway)
	m.set_shader_parameter("backlight", backlight)
	return m

# ---------------------------------------------------------------------------
# Placement
# ---------------------------------------------------------------------------
func _add_chunked(meshes: Array, mat: Material, items: Array, shadows: bool) -> void:
	# items: [mesh_index, Transform3D]; split into spatial chunks so off-screen ones are culled
	var buckets := {}
	for it in items:
		var xf: Transform3D = it[1]
		var key := Vector3i(it[0], int(floor(xf.origin.x / CHUNK)), int(floor(xf.origin.z / CHUNK)))
		if not buckets.has(key):
			buckets[key] = []
		buckets[key].append(xf)
	for key in buckets:
		var list: Array = buckets[key]
		var mm := MultiMesh.new()
		mm.transform_format = MultiMesh.TRANSFORM_3D
		mm.mesh = meshes[key.x]
		mm.instance_count = list.size()
		for i in range(list.size()):
			mm.set_instance_transform(i, list[i])
		var mmi := MultiMeshInstance3D.new()
		mmi.multimesh = mm
		mmi.material_override = mat
		mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if shadows else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		host.add_child(mmi)

func _xf(x: float, z: float, s: float, sy: float = -1.0, yaw: float = -1.0) -> Transform3D:
	var r := rng.randf() * TAU if yaw < 0.0 else yaw
	return Transform3D(Basis(Vector3.UP, r).scaled(Vector3(s, s if sy < 0.0 else sy, s)), Vector3(x, 0, z))

func build() -> void:
	# grass is painted cards (4 clump shapes in the atlas); flowers and stones are meshes
	var card := [mesh_card()]
	var flowers := [mesh_daisy(), mesh_buttercup(), mesh_lupine(), mesh_forgetmenot()]
	var stones := [mesh_round_stone(), mesh_slab(), mesh_pebbles(), mesh_mossy_rock()]

	var nz_tuft := FastNoiseLite.new(); nz_tuft.seed = 31; nz_tuft.frequency = 0.16
	var nz_tall := FastNoiseLite.new(); nz_tall.seed = 32; nz_tall.frequency = 0.12
	var nz_clov := FastNoiseLite.new(); nz_clov.seed = 33; nz_clov.frequency = 0.22
	var nz_flow := FastNoiseLite.new(); nz_flow.seed = 34; nz_flow.frequency = 0.2
	var nz_kind := FastNoiseLite.new(); nz_kind.seed = 35; nz_kind.frequency = 0.07
	var it_carpet: Array = []; var it_tuft: Array = []; var it_tall: Array = []; var it_clover: Array = []; var it_ros: Array = []
	var it_brush: Array = []; var it_flow: Array = []; var it_stone: Array = []
	for z in range(L.H):
		for x in range(L.W):
			var i: int = z * L.W + x
			if L.walk[i] == 0:
				continue
			var c: Vector2 = L.cell_center(x, z)
			if c.distance_to(L.TOWN + Vector2(0, 2)) < 11.5 or c.distance_to(L.SHRINE) < 3.2:
				continue
			var dirt: float = L.dirt_at(c.x, c.y)
			var edge: bool = L.dist_to_wall(x, z) <= 2
			if L.brush[i] > 0:
				# League-style tall grass: big, dark, dense clumps
				for k in range(10):
					var px := c.x + rng.randf_range(-0.5, 0.5); var pz := c.y + rng.randf_range(-0.5, 0.5)
					it_brush.append([0, _xf(px, pz, rng.randf_range(3.6, 4.6))])
				continue
			# carpet: dense painted clumps, thinning smoothly toward bare dirt (decided
			# per card at its own position, so no grid pattern shows through)
			for k in range(12):
				var px := c.x + rng.randf_range(-0.5, 0.5); var pz := c.y + rng.randf_range(-0.5, 0.5)
				var dd: float = L.dirt_at(px, pz)
				if rng.randf() > 1.0 - smoothstep(0.25, 0.7, dd):
					continue
				it_carpet.append([0, _xf(px, pz, rng.randf_range(1.3, 2.1) * (1.0 - dd * 0.5))])
			if dirt > 0.55:
				# pebbles gather on bare soil and along the trail
				if rng.randf() < 0.22:
					it_stone.append([2, _xf(c.x + rng.randf_range(-0.5, 0.5), c.y + rng.randf_range(-0.5, 0.5), rng.randf_range(0.8, 1.3))])
				continue
			# bigger, brighter clumps in clusters, more of them near walls/edges
			var tn := nz_tuft.get_noise_2d(c.x, c.y)
			if (tn > 0.25 or edge) and rng.randf() < (0.4 if edge else 0.25):
				it_tuft.append([0, _xf(c.x + rng.randf_range(-0.4, 0.4), c.y + rng.randf_range(-0.4, 0.4), rng.randf_range(2.4, 3.2))])
			# flowers: small patches, one species per patch
			if nz_flow.get_noise_2d(c.x, c.y) > 0.18 and rng.randf() < 0.65:
				var kind := int(clampf((nz_kind.get_noise_2d(c.x, c.y) * 0.5 + 0.5) * 4.0, 0.0, 3.99))
				it_flow.append([kind, _xf(c.x + rng.randf_range(-0.45, 0.45), c.y + rng.randf_range(-0.45, 0.45), rng.randf_range(0.85, 1.2))])
			# stones: mostly small, the occasional mossy rock near the edges
			var sr := rng.randf()
			if dirt > 0.2 and sr < 0.08:
				it_stone.append([rng.randi() % 3, _xf(c.x + rng.randf_range(-0.4, 0.4), c.y + rng.randf_range(-0.4, 0.4), rng.randf_range(0.7, 1.2))])
			elif sr < 0.012:
				it_stone.append([0 if rng.randf() < 0.5 else 1, _xf(c.x, c.y, rng.randf_range(0.8, 1.3))])
			elif edge and sr < 0.04:
				it_stone.append([3, _xf(c.x + rng.randf_range(-0.3, 0.3), c.y + rng.randf_range(-0.3, 0.3), rng.randf_range(0.8, 1.6))])

	_add_chunked(card, card_mat(0.72, 1.12), it_carpet, false)
	_add_chunked(card, card_mat(0.62, 1.2, Vector3(1.02, 1.05, 0.9)), it_tuft, false)
	_add_chunked(card, card_mat(0.36, 0.8, Vector3(0.95, 1.0, 1.02), 0.7), it_brush, false)
	_add_chunked(flowers, flora_mat(1.0, 0.35), it_flow, false)
	_add_chunked(stones, flora_mat(0.0, 0.0), it_stone, true)
