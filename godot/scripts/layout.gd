@tool
## Area layout for the look-dev scene: same coordinates as the browser game
## (x east, z south; the town is south, the first camp north of it).
extends RefCounted

const ORIGIN := Vector2(-36.0, 38.0)
const W := 72
const H := 68
const TOWN := Vector2(0.0, 88.0)
const FOUNTAIN := Vector2(0.0, 91.0)
const CAMP := Vector2(0.0, 66.0)
const SHRINE := Vector2(0.0, 46.0)

var walk := PackedByteArray()       # 1 = walkable
var brush := PackedInt32Array()     # tall-grass patch id (0 = none)
var trail := PackedFloat32Array()   # 1 = trail centre, fades out
var dist_walk := PackedInt32Array() # cells from the nearest walkable cell
var noise := FastNoiseLite.new()
var houses: Array = []              # [Vector2 pos, float rot, int variant]
var brush_patches: Array = []       # {id, c: Vector2, r}
var lamps: Array = []
var corridors := [
	{"pts": [Vector2(0, 80), Vector2(0.8, 74), Vector2(0, 66)], "w": 7.0},
	{"pts": [Vector2(0, 66), Vector2(-12, 63), Vector2(-22, 60)], "w": 5.4},
	{"pts": [Vector2(0, 66), Vector2(12, 62), Vector2(22, 58)], "w": 5.4},
	{"pts": [Vector2(0, 66), Vector2(-1, 56), Vector2(0, 46)], "w": 5.4},
]

func _init() -> void:
	noise.seed = 7331
	noise.frequency = 0.15
	var n := W * H
	walk.resize(n); brush.resize(n); trail.resize(n); dist_walk.resize(n)
	walk.fill(0); brush.fill(0); trail.fill(0.0)
	carve_circle(TOWN, 14.0, 0.0)
	carve_circle(CAMP, 8.0, 1.8)
	carve_circle(SHRINE, 8.0, 1.8)
	carve_circle(Vector2(-22, 60), 9.0, 1.8)
	carve_circle(Vector2(22, 58), 9.0, 1.8)
	for c in corridors:
		var pts: Array = c["pts"]
		for i in range(pts.size() - 1):
			var a: Vector2 = pts[i]
			var b: Vector2 = pts[i + 1]
			var steps := int(a.distance_to(b) * 2.0)
			for s in range(steps + 1):
				var p := a.lerp(b, float(s) / steps)
				carve_circle(p, c["w"] * 0.5 + noise.get_noise_2dv(p * 1.3) * 0.9, 0.0)
				stamp_trail(p, 1.3 + noise.get_noise_2dv(p * 0.9) * 0.6)
	# worn ground in the camp centre
	for z in range(H):
		for x in range(W):
			var p := cell_center(x, z)
			var d := p.distance_to(CAMP)
			if d < 4.5:
				var i := z * W + x
				trail[i] = maxf(trail[i], clampf(1.0 - d / 4.8, 0.0, 1.0) * 0.95)
	# town: fountain + houses on the south arc + lamps
	block_circle(FOUNTAIN, 1.8)
	for k in range(7):
		var ang := -PI * 0.05 + k * (PI * 1.1 / 6.0)
		var hp := TOWN + Vector2(cos(ang), sin(ang)) * 12.5 + Vector2(0, 2)
		block_circle(hp, 2.0)
		houses.append([hp, -ang + PI / 2.0, k])
	for k in range(6):
		var a2 := k * PI / 3.0 + 0.3
		var lp := TOWN + Vector2(0, 2) + Vector2(cos(a2), sin(a2)) * 9.5
		if walkable(lp.x, lp.y):
			lamps.append(lp)
	block_circle(SHRINE, 0.9)
	# tall grass (LoL-style brush)
	add_brush(Vector2(-3.6, 75.5), 2.0)
	add_brush(Vector2(6.2, 61.5), 2.3)
	add_brush(Vector2(-6.5, 60.5), 1.9)
	add_brush(Vector2(3.5, 51.0), 1.8)
	add_brush(Vector2(-15.0, 62.5), 1.9)
	compute_distance()

func idx(x: float, z: float) -> int:
	var cx := int(floor(x - ORIGIN.x))
	var cz := int(floor(z - ORIGIN.y))
	if cx < 0 or cz < 0 or cx >= W or cz >= H:
		return -1
	return cz * W + cx

func cell_center(cx: int, cz: int) -> Vector2:
	return Vector2(ORIGIN.x + cx + 0.5, ORIGIN.y + cz + 0.5)

func walkable(x: float, z: float) -> bool:
	var i := idx(x, z)
	return i >= 0 and walk[i] == 1

func is_open(x: float, z: float, r: float = 0.4) -> bool:
	var k := r * 0.72
	return walkable(x, z) and walkable(x + k, z + k) and walkable(x - k, z + k) and walkable(x + k, z - k) and walkable(x - k, z - k)

func brush_at(x: float, z: float) -> int:
	var i := idx(x, z)
	return brush[i] if i >= 0 else 0

func carve_circle(c: Vector2, r: float, wobble: float) -> void:
	var R := int(ceil(r + wobble + 1.0))
	for z in range(int(c.y) - R, int(c.y) + R + 1):
		for x in range(int(c.x) - R, int(c.x) + R + 1):
			var i := idx(x + 0.5, z + 0.5)
			if i < 0:
				continue
			var d := Vector2(x + 0.5, z + 0.5) - c
			var w := 0.0
			if wobble > 0.0:
				w = noise.get_noise_2d(atan2(d.y, d.x) * 2.0 + c.x * 0.3, c.y * 0.3) * wobble
			if d.length() < r + w:
				walk[i] = 1

func block_circle(c: Vector2, r: float) -> void:
	for z in range(int(c.y - r) - 1, int(c.y + r) + 2):
		for x in range(int(c.x - r) - 1, int(c.x + r) + 2):
			var i := idx(x + 0.5, z + 0.5)
			if i >= 0 and Vector2(x + 0.5, z + 0.5).distance_to(c) < r:
				walk[i] = 0

func stamp_trail(p: Vector2, w: float) -> void:
	for z in range(int(p.y) - 4, int(p.y) + 5):
		for x in range(int(p.x) - 4, int(p.x) + 5):
			var i := idx(x + 0.5, z + 0.5)
			if i < 0 or p.distance_to(TOWN) < 10.0:
				continue
			var d := Vector2(x + 0.5, z + 0.5).distance_to(p)
			trail[i] = maxf(trail[i], clampf(1.0 - (d - w) / 1.4, 0.0, 1.0))

func add_brush(c: Vector2, r: float) -> void:
	var id := brush_patches.size() + 1
	brush_patches.append({"id": id, "c": c, "r": r})
	for z in range(int(c.y - r) - 2, int(c.y + r) + 3):
		for x in range(int(c.x - r) - 2, int(c.x + r) + 3):
			var i := idx(x + 0.5, z + 0.5)
			if i < 0 or walk[i] == 0:
				continue
			var p := Vector2(x + 0.5, z + 0.5)
			if p.distance_to(c) < r + noise.get_noise_2dv(p * 2.0) * 0.6:
				brush[i] = id

const HI := 4                       # data texture texels per world unit
var dirt_hi := PackedFloat32Array() # high-res dirt (trails + patches), shared by ground & flora

static func _bilerp(arr: PackedFloat32Array, w: int, h: int, fx: float, fz: float) -> float:
	fx = clampf(fx, 0.0, w - 1.001); fz = clampf(fz, 0.0, h - 1.001)
	var ix := int(fx); var iz := int(fz)
	var tx := fx - ix; var tz := fz - iz
	return lerpf(lerpf(arr[iz * w + ix], arr[iz * w + ix + 1], tx), lerpf(arr[(iz + 1) * w + ix], arr[(iz + 1) * w + ix + 1], tx), tz)

## Soft dirt amount at a world position (trails, patches, camp wear).
func dirt_at(x: float, z: float) -> float:
	return _bilerp(dirt_hi, W * HI, H * HI, (x - ORIGIN.x) * HI - 0.5, (z - ORIGIN.y) * HI - 0.5)

## Cells from a walkable cell to the nearest wall/forest.
func dist_to_wall(cx: int, cz: int) -> int:
	return wall_dist[cz * W + cx]

var wall_dist := PackedInt32Array()

func compute_distance() -> void:
	wall_dist.resize(W * H)
	wall_dist.fill(999)
	var wq: Array[int] = []
	for i in range(W * H):
		if walk[i] == 0:
			wall_dist[i] = 0
			wq.append(i)
	var wh := 0
	while wh < wq.size():
		var i := wq[wh]; wh += 1
		var x := i % W
		var z := i / W
		var nd := wall_dist[i] + 1
		if nd > 12:
			continue
		for j in [i - 1 if x > 0 else -1, i + 1 if x < W - 1 else -1, i - W if z > 0 else -1, i + W if z < H - 1 else -1]:
			if j >= 0 and wall_dist[j] > nd:
				wall_dist[j] = nd
				wq.append(j)
	dist_walk.fill(999)
	var q: Array[int] = []
	for i in range(W * H):
		if walk[i] == 1:
			dist_walk[i] = 0
			q.append(i)
	var h := 0
	while h < q.size():
		var i := q[h]; h += 1
		var x := i % W
		var z := i / W
		var nd := dist_walk[i] + 1
		if nd > 20:
			continue
		for j in [i - 1 if x > 0 else -1, i + 1 if x < W - 1 else -1, i - W if z > 0 else -1, i + W if z < H - 1 else -1]:
			if j >= 0 and dist_walk[j] > nd:
				dist_walk[j] = nd
				q.append(j)

static func _blur(src: PackedFloat32Array, w: int, h: int, rad: int) -> PackedFloat32Array:
	var tmp := PackedFloat32Array(); tmp.resize(w * h)
	var out := PackedFloat32Array(); out.resize(w * h)
	for z in range(h):
		for x in range(w):
			var acc := 0.0; var cnt := 0
			for k in range(-rad, rad + 1):
				var xx := x + k
				if xx >= 0 and xx < w:
					acc += src[z * w + xx]; cnt += 1
			tmp[z * w + x] = acc / cnt
	for z in range(h):
		for x in range(w):
			var acc := 0.0; var cnt := 0
			for k in range(-rad, rad + 1):
				var zz := z + k
				if zz >= 0 and zz < h:
					acc += tmp[zz * w + x]; cnt += 1
			out[z * w + x] = acc / cnt
	return out

## Data texture: r = trail dirt, g = plaza stone, b = brush, a = walkable (soft).
func make_mat_texture() -> ImageTexture:
	var walkf := PackedFloat32Array(); walkf.resize(W * H)
	var stone := PackedFloat32Array(); stone.resize(W * H)
	var br := PackedFloat32Array(); br.resize(W * H)
	for z in range(H):
		for x in range(W):
			var i := z * W + x
			var p := cell_center(x, z)
			walkf[i] = 1.0 if walk[i] == 1 or p.distance_to(FOUNTAIN) < 2.2 or _near_house(p) else 0.0
			stone[i] = 1.0 if p.distance_to(TOWN + Vector2(0, 2)) < 11.0 or p.distance_to(SHRINE) < 3.0 else 0.0
			br[i] = 1.0 if brush[i] > 0 else 0.0
	var bw := _blur(walkf, W, H, 1)
	var bt := _blur(trail, W, H, 1)
	var bs := _blur(stone, W, H, 1)
	var bb := _blur(br, W, H, 1)
	# Evaluated per texel at 4x resolution: the smooth per-cell layers are
	# interpolated, and the scattered dirt patches come straight from continuous
	# noise, so every edge is round instead of following the 1-unit grid.
	var pn := FastNoiseLite.new(); pn.seed = 77; pn.frequency = 0.17; pn.fractal_octaves = 3
	var WH := W * HI
	var HH := H * HI
	dirt_hi.resize(WH * HH)
	var img := Image.create_empty(WH, HH, false, Image.FORMAT_RGBAH) # 16-bit: no banding
	for tz in range(HH):
		for tx in range(WH):
			var fx := (tx + 0.5) / HI - 0.5
			var fz := (tz + 0.5) / HI - 0.5
			var wx := ORIGIN.x + (tx + 0.5) / HI
			var wz := ORIGIN.y + (tz + 0.5) / HI
			var walk_v := _bilerp(bw, W, H, fx, fz)
			var d := _bilerp(bt, W, H, fx, fz)
			if Vector2(wx, wz).distance_to(TOWN) > 13.0 and walk_v > 0.5:
				var v := pn.get_noise_2d(wx, wz)
				d = maxf(d, smoothstep(0.48, 0.64, v) * 0.8 * smoothstep(0.5, 0.9, walk_v))
			dirt_hi[tz * WH + tx] = d
			img.set_pixel(tx, tz, Color(clampf(d, 0.0, 1.0), clampf(_bilerp(bs, W, H, fx, fz), 0.0, 1.0), clampf(_bilerp(bb, W, H, fx, fz), 0.0, 1.0), clampf(walk_v, 0.0, 1.0)))
	return ImageTexture.create_from_image(img)

func _near_house(p: Vector2) -> bool:
	for h in houses:
		if p.distance_to(h[0]) < 2.6:
			return true
	return false

## Painted grass colour (2 texels per unit): large blotches, sunlit and cool
## patches, plus the brush-stroke direction in alpha. Ground and grass both read it.
func make_macro_texture() -> ImageTexture:
	var MW := W * 2
	var MH := H * 2
	var big := FastNoiseLite.new(); big.seed = 11; big.frequency = 0.055; big.fractal_octaves = 3
	var mid := FastNoiseLite.new(); mid.seed = 12; mid.frequency = 0.21; mid.fractal_octaves = 3
	var ang := FastNoiseLite.new(); ang.seed = 13; ang.frequency = 0.045
	var base := Color(0.24, 0.50, 0.13)
	var town := Color(0.30, 0.55, 0.16)
	var img := Image.create_empty(MW, MH, false, Image.FORMAT_RGBAH) # 16-bit: no colour banding
	for pz in range(MH):
		for px in range(MW):
			var x := ORIGIN.x + px * 0.5 + 0.25
			var z := ORIGIN.y + pz * 0.5 + 0.25
			var t := clampf((Vector2(x, z).distance_to(TOWN) - 12.0) / 6.0, 0.0, 1.0)
			var c := town.lerp(base, t)
			var b := big.get_noise_2d(x, z) * 0.55 + 0.5
			var m := mid.get_noise_2d(x + 3.0, z) * 0.55 + 0.5
			c *= 0.8 + clampf(b, 0.0, 1.0) * 0.38
			var sun := smoothstep(0.58, 0.82, m) * 0.55
			var cool := smoothstep(0.42, 0.12, m) * 0.4
			c = Color(c.r * (1.0 + 0.28 * sun - 0.28 * cool), c.g * (1.0 + 0.2 * sun - 0.12 * cool), c.b * (1.0 - 0.28 * sun - 0.02 * cool))
			c.a = ang.get_noise_2d(x + 50.0, z) * 0.5 + 0.5
			img.set_pixel(px, pz, c)
	return ImageTexture.create_from_image(img)
