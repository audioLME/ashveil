// Painted grass cards (technique adapted from the BinbunGrass sample):
// each clump is a camera-facing quad with a hand-painted grass shape, cut with a
// dithered alpha edge. Its colour is read from the SAME painted map as the ground
// at the card's own world position, so clumps melt into the soil like brush
// strokes. Darker bases, a lighter crown, wind sway and units pushing through.
shader_type spatial;
render_mode cull_disabled, diffuse_lambert_wrap, specular_disabled;
#include "res://shaders/noise.gdshaderinc"
#include "res://shaders/dither.gdshaderinc"

uniform sampler2D shape_atlas : filter_linear_mipmap, hint_default_black;
uniform float alpha_cut_start = 0.4;
uniform float alpha_cut_end = 0.6;
uniform float base_dark = 0.72;
uniform float top_light = 1.12;
uniform vec3 tint = vec3(1.0);
uniform float wind = 0.55;
uniform vec2 wind_dir = vec2(0.8, 0.6);
uniform vec4 pushers[8];
uniform float backlight = 0.25;

varying flat int id;
varying vec3 wpos;
varying vec3 root;

vec2 atlas_uv(vec2 uv, int index, int size) {
	int i = index % (size * size);
	vec2 tile = 1.0 / vec2(float(size));
	return uv * tile + vec2(float(i % size), float(i / size)) * tile;
}

void vertex() {
	root = MODEL_MATRIX[3].xyz;
	id = INSTANCE_ID;
	float sx = length(MODEL_MATRIX[0].xyz);
	float sy = length(MODEL_MATRIX[1].xyz);
	// face the camera, keep the instance's size
	mat4 bb = mat4(MAIN_CAM_INV_VIEW_MATRIX[0] * sx, MAIN_CAM_INV_VIEW_MATRIX[1] * sy, MAIN_CAM_INV_VIEW_MATRIX[2] * sx, MODEL_MATRIX[3]);
	MODELVIEW_MATRIX = VIEW_MATRIX * bb;
	// wind + push-aside, computed in world space then brought into card space
	float h = 1.0 - UV.y;
	float hm = h * h;
	vec2 wd = normalize(wind_dir);
	float gust = t_noise(root.xz * 0.06 - wd * TIME * 0.35);
	float sway = sin(dot(root.xz, wd) * 0.45 + TIME * 1.9 + float(id % 7)) * 0.35 + sin(dot(root.xz, wd) * 1.3 + TIME * 3.1 + root.x) * 0.15;
	vec3 off = vec3(wd.x, 0.0, wd.y) * (gust * 1.2 + sway) * wind * hm * 0.25;
	for (int i = 0; i < 8; i++) {
		vec4 pu = pushers[i];
		if (pu.z <= 0.0) { continue; }
		vec2 d = root.xz - pu.xy;
		float dl = length(d);
		float f = 1.0 - smoothstep(pu.z * 0.4, pu.z, dl);
		off.xz += d / max(dl, 0.001) * f * hm * 0.35;
		off.y -= f * hm * 0.2;
	}
	vec3 cam_r = MAIN_CAM_INV_VIEW_MATRIX[0].xyz, cam_u = MAIN_CAM_INV_VIEW_MATRIX[1].xyz, cam_b = MAIN_CAM_INV_VIEW_MATRIX[2].xyz;
	VERTEX += vec3(dot(off, cam_r) / sx, dot(off, cam_u) / sy, dot(off, cam_b) / sx);
	wpos = (bb * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	float shape = texture(shape_atlas, atlas_uv(UV, id, 2)).r;
	float a = clamp((shape - alpha_cut_start) / (alpha_cut_end - alpha_cut_start), 0.0, 1.0);
	a = step(bayer4(FRAGCOORD.xy) + 0.01, a);
	if (a < 0.1) { discard; }
	float h = 1.0 - UV.y;
	vec3 base = texture(macro_tex, area_uv(wpos.xz)).rgb;
	vec4 m = texture(mat_tex, area_uv(root.xz));
	vec3 col = base * mix(base_dark, top_light, smoothstep(0.0, 0.9, h)) * tint * (0.9 + 0.2 * shape);
	col = mix(col, vec3(0.34, 0.29, 0.16), m.r * 0.2);
	ALBEDO = col;
	ROUGHNESS = 1.0;
	NORMAL = normalize((VIEW_MATRIX * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
	BACKLIGHT = col * h * backlight;
}
