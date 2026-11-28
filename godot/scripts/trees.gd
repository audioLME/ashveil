@tool
## Genshin-style stylized trees, fully procedural:
##  · a low-poly trunk with forking branches (bark surface)
##  · a canopy made of a few hundred alpha-cut leaf cards clustered into puffy
##    blobs. Every card's lighting normal points away from the canopy centre, so
##    light wraps the crown like a soft painted ball, while the cut-out leaves keep
##    a fluffy, leafy silhouette. Cards face the camera (expanded in the shader).
##  · the leaf atlas (4 cluster shapes, incl. pine needles) is painted in code.
extends RefCounted

const LEAF_SH := preload("res://shaders/leaves.gdshader")
const BARK_SH := preload("res://shaders/bark.gdshader")
const ATLAS := 512

var rng := RandomNumberGenerator.new()
var atlas: ImageTexture

func _init() -> void:
	rng.seed = 1234
	atlas = _paint_atlas()

# ---------------------------------------------------------------------------
# Leaf atlas: R = coverage (alpha), G = painted shading inside each leaf
# ---------------------------------------------------------------------------
func _paint_atlas() -> ImageTexture:
	var img := Image.create_empty(ATLAS, ATLAS, false, Image.FORMAT_RGBA8)
	img.fill(Color(0, 0, 0, 1))
	var T := ATLAS / 2
	for tile in range(4):
		var ox := (tile % 2) * T
		var oy := (tile / 2) * T
		var c := Vector2(ox + T * 0.5, oy + T * 0.55)
		var count := 26 if tile < 3 else 60
		for k in range(count):
			var ang := rng.randf_range(-PI, PI)
			var base := c + Vector2(cos(ang), sin(ang)) * rng.randf_range(0.0, T * 0.16)
			var L: float
			var Wd: float
			if tile < 3:
				L = rng.randf_range(T * 0.2, T * 0.32) * (1.0 + 0.15 * tile)
				Wd = L * rng.randf_range(0.26, 0.36) * (1.15 if tile == 1 else 1.0)
			else: # pine: long thin needles fanning out
				L = rng.randf_range(T * 0.22, T * 0.38)
				Wd = L * 0.06
			_leaf(img, base, ang, L, Wd, Rect2i(ox, oy, T, T))
	img.generate_mipmaps()
	return ImageTexture.create_from_image(img)

func _leaf(img: Image, base: Vector2, ang: float, L: float, Wd: float, clip: Rect2i) -> void:
	var dir := Vector2(cos(ang), sin(ang))
	var nrm := Vector2(-dir.y, dir.x)
	var tip := base + dir * L
	var lo := Vector2(minf(base.x, tip.x), minf(base.y, tip.y)) - Vector2(Wd + 2, Wd + 2)
	var hi := Vector2(maxf(base.x, tip.x), maxf(base.y, tip.y)) + Vector2(Wd + 2, Wd + 2)
	var x0 := maxi(int(lo.x), clip.position.x + 1); var x1 := mini(int(hi.x), clip.end.x - 2)
	var y0 := maxi(int(lo.y), clip.position.y + 1); var y1 := mini(int(hi.y), clip.end.y - 2)
	var tone := rng.randf_range(-0.12, 0.12)
	for y in range(y0, y1 + 1):
		for x in range(x0, x1 + 1):
			var p := Vector2(x + 0.5, y + 0.5) - base
			var u := p.dot(dir)
			if u < 0.0 or u > L:
				continue
			var v := p.dot(nrm)
			var hw := Wd * pow(sin(PI * u / L), 0.75)
			var d := absf(v) - hw
			var cov := clampf(0.5 - d / 1.5, 0.0, 1.0)
			if cov <= 0.0:
				continue
			# painterly shading: lighter toward the tip, one half lighter, soft midrib
			var shade := 0.5 + 0.4 * (u / L) + (0.12 if v > 0.0 else -0.06) - 0.12 * (1.0 - clampf(absf(v) / 1.6, 0.0, 1.0)) + tone
			var px := img.get_pixel(x, y)
			var r := maxf(px.r, cov)
			var g := lerpf(px.g, clampf(shade, 0.0, 1.0), cov)
			img.set_pixel(x, y, Color(r, g, 0, 1))

# ---------------------------------------------------------------------------
# Mesh generation
# ---------------------------------------------------------------------------
class Arr:
	var v := PackedVector3Array()
	var n := PackedVector3Array()
	var c := PackedColorArray()
	var uv := PackedVector2Array()
	var uv2 := PackedVector2Array()
	var idx := PackedInt32Array()
	func to_arrays() -> Array:
		var a := []
		a.resize(Mesh.ARRAY_MAX)
		a[Mesh.ARRAY_VERTEX] = v; a[Mesh.ARRAY_NORMAL] = n; a[Mesh.ARRAY_COLOR] = c
		a[Mesh.ARRAY_TEX_UV] = uv; a[Mesh.ARRAY_TEX_UV2] = uv2; a[Mesh.ARRAY_INDEX] = idx
		return a

## Tapered branch segment (low-poly cylinder) from a to b.
func _limb(A: Arr, a: Vector3, b: Vector3, r0: float, r1: float, col: Color, sides := 7) -> void:
	var axis := (b - a).normalized()
	var side := axis.cross(Vector3.FORWARD if absf(axis.dot(Vector3.FORWARD)) < 0.9 else Vector3.RIGHT).normalized()
	var side2 := axis.cross(side)
	var first := A.v.size()
	for ring in range(2):
		var p := a if ring == 0 else b
		var r := r0 if ring == 0 else r1
		for s in range(sides + 1):
			var t := TAU * s / sides
			var off := side * cos(t) + side2 * sin(t)
			A.v.append(p + off * r); A.n.append(off)
			var k := 0.75 + 0.35 * cos(t + 0.8) # painted light side
			A.c.append(Color(col.r * k, col.g * k, col.b * k, 1.0 if ring == 1 else 0.0))
			A.uv.append(Vector2(float(s) / sides, float(ring))); A.uv2.append(Vector2.ZERO)
	for s in range(sides):
		var i0 := first + s
		var i1 := first + sides + 1 + s
		A.idx.append_array([i0, i1, i0 + 1, i0 + 1, i1, i1 + 1])

## One camera-facing leaf card (4 verts at the same centre, expanded in the shader).
func _card(A: Arr, center: Vector3, canopy: Vector3, size: float, ao: float, tile: int) -> void:
	var nrm := (center - canopy).normalized()
	nrm = (nrm + Vector3(0, 0.35, 0)).normalized()
	var first := A.v.size()
	var hue := rng.randf()
	var corners := [Vector2(0, 0), Vector2(1, 0), Vector2(1, 1), Vector2(0, 1)]
	var rot := rng.randf() * TAU
	for k in range(4):
		var cuv: Vector2 = corners[k]
		var o := Vector2(cuv.x - 0.5, 0.5 - cuv.y).rotated(rot) * size
		A.v.append(center); A.n.append(nrm)
		A.c.append(Color(ao, hue, (tile + 0.5) / 4.0, 1.0))
		A.uv.append(cuv); A.uv2.append(o)
	A.idx.append_array([first, first + 1, first + 2, first, first + 2, first + 3])

func broadleaf_mesh(leaf_mat: Material, bark_mat: Material, seed_v: int) -> ArrayMesh:
	rng.seed = seed_v
	var bark := Arr.new()
	var leaves := Arr.new()
	var bcol := Color("4a3424").srgb_to_linear()
	var h := rng.randf_range(1.6, 2.2)
	var top := Vector3(rng.randf_range(-0.15, 0.15), h, rng.randf_range(-0.15, 0.15))
	_limb(bark, Vector3.ZERO, top, 0.26, 0.16, bcol)
	# roots flare
	for k in range(3):
		var a := TAU * k / 3.0 + rng.randf()
		_limb(bark, Vector3(cos(a) * 0.05, 0.25, sin(a) * 0.05), Vector3(cos(a) * 0.45, -0.05, sin(a) * 0.45), 0.12, 0.04, bcol, 5)
	var canopy := top + Vector3(0, 0.9, 0)
	var clusters: Array = [[canopy + Vector3(0, 0.25, 0), 1.05]]
	var nb := rng.randi_range(3, 5)
	for k in range(nb):
		var a := TAU * k / nb + rng.randf_range(-0.4, 0.4)
		var cpos := top + Vector3(cos(a) * rng.randf_range(0.7, 1.0), rng.randf_range(0.45, 1.0), sin(a) * rng.randf_range(0.7, 1.0))
		_limb(bark, top - Vector3(0, 0.3, 0), cpos, 0.11, 0.05, bcol, 5)
		clusters.append([cpos, rng.randf_range(0.7, 0.95)])
	# Crown = solid dark core blob per cluster + one shell of spaced leaf cards on its
	# surface. (A volume of hundreds of overlapping cards had ~30 layers per pixel, many
	# at nearly the same depth, so the visible leaves reshuffled at the slightest change.)
	var placed: Array = []
	for cl in clusters:
		var cc: Vector3 = cl[0]
		var r: float = cl[1]
		_blob(bark, cc, r * 0.82, canopy, Color("2e5e2a").srgb_to_linear())
		var n := int(46 * r * r)
		for k in range(n):
			var d := Vector3(rng.randf_range(-1, 1), rng.randf_range(-0.45, 1), rng.randf_range(-1, 1)).normalized()
			var p := cc + d * r * rng.randf_range(0.86, 1.0)
			if not _spaced(placed, p, 0.26):
				continue
			placed.append(p)
			var ao := clampf(0.45 + 0.4 * d.y + (p.y - canopy.y) * 0.15, 0.0, 1.0)
			_card(leaves, p, canopy, rng.randf_range(0.7, 0.95), ao, rng.randi() % 3)
	return _build(bark, leaves, bark_mat, leaf_mat)

## True when p is at least min_d away from every already placed card centre.
func _spaced(placed: Array, p: Vector3, min_d: float) -> bool:
	for q in placed:
		if p.distance_squared_to(q) < min_d * min_d:
			return false
	return true

## Low-poly lumpy sphere (the dark inner crown), normals pointing away from the canopy
## centre like the leaf cards, so it lights the same way.
func _blob(A: Arr, c: Vector3, r: float, canopy: Vector3, col: Color) -> void:
	var rings := 6
	var segs := 9
	var first := A.v.size()
	for i in range(rings + 1):
		var th := PI * i / rings
		for j in range(segs + 1):
			var ph := TAU * j / segs
			var d := Vector3(sin(th) * cos(ph), cos(th), sin(th) * sin(ph))
			var lump := 1.0 + 0.12 * sin(ph * 3.0 + c.x * 5.0) * sin(th * 2.0 + c.z * 3.0)
			var p := c + d * r * lump * Vector3(1.0, 0.85, 1.0)
			A.v.append(p)
			A.n.append((p - canopy).normalized())
			A.c.append(Color(col.r, col.g, col.b, 1.0))
			A.uv.append(Vector2(float(j) / segs, float(i) / rings)); A.uv2.append(Vector2.ZERO)
	for i in range(rings):
		for j in range(segs):
			var a := first + i * (segs + 1) + j
			var b := a + segs + 1
			A.idx.append_array([a, a + 1, b, a + 1, b + 1, b])

func pine_mesh(leaf_mat: Material, bark_mat: Material, seed_v: int) -> ArrayMesh:
	rng.seed = seed_v
	var bark := Arr.new()
	var leaves := Arr.new()
	var bcol := Color("3e2c1e").srgb_to_linear()
	var h := rng.randf_range(3.6, 4.4)
	_limb(bark, Vector3.ZERO, Vector3(0, h, 0), 0.22, 0.05, bcol)
	var canopy := Vector3(0, h * 0.55, 0)
	var tiers := 5
	for t in range(tiers):
		var f := float(t) / (tiers - 1)
		var y := lerpf(1.1, h - 0.2, f)
		var R := lerpf(1.25, 0.3, f)
		var n := int(lerpf(46, 10, f))
		for k in range(n):
			var a := rng.randf() * TAU
			var rr := R * sqrt(rng.randf_range(0.25, 1.0))
			var p := Vector3(cos(a) * rr, y - rr * 0.35 + rng.randf_range(-0.1, 0.12), sin(a) * rr)
			var ao := clampf(0.3 + f * 0.5 + rr / R * 0.3, 0.0, 1.0)
			_card(leaves, p, canopy, rng.randf_range(0.6, 0.85), ao, 3)
	return _build(bark, leaves, bark_mat, leaf_mat)

func _build(bark: Arr, leaves: Arr, bark_mat: Material, leaf_mat: Material) -> ArrayMesh:
	var m := ArrayMesh.new()
	m.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, bark.to_arrays())
	m.surface_set_material(0, bark_mat)
	m.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, leaves.to_arrays())
	m.surface_set_material(1, leaf_mat)
	return m

# ---------------------------------------------------------------------------
# Materials
# ---------------------------------------------------------------------------
func leaf_material(dark: Color, mid: Color, light: Color) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = LEAF_SH
	m.set_shader_parameter("leaf_atlas", atlas)
	m.set_shader_parameter("col_dark", dark)
	m.set_shader_parameter("col_mid", mid)
	m.set_shader_parameter("col_light", light)
	return m

func bark_material() -> ShaderMaterial:
	var m := ShaderMaterial.new()
	m.shader = BARK_SH
	return m
