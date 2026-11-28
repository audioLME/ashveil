// Genshin-style canopy: camera-facing leaf cards with alpha-cut painted leaves.
// Normals point away from the crown centre (baked in the mesh), lighting uses a
// soft toon ramp, sunlit crowns get a bright yellow-green highlight, edges glow
// when back-lit, and the crown sways while individual cards flutter.
shader_type spatial;
render_mode cull_disabled, specular_disabled;
#include "res://shaders/dither.gdshaderinc"

uniform sampler2D leaf_atlas : filter_linear_mipmap, hint_default_black;
uniform vec3 col_dark : source_color = vec3(0.12, 0.25, 0.17);
uniform vec3 col_mid : source_color = vec3(0.25, 0.48, 0.18);
uniform vec3 col_light : source_color = vec3(0.78, 0.88, 0.42);
uniform float wind = 1.0;
uniform float highlight = 0.3;
uniform float rim_glow = 0.25;

varying float ao;
varying float hue;
varying float tile;

void vertex() {
	ao = COLOR.r;
	hue = COLOR.g;
	tile = floor(COLOR.b * 4.0);
	vec3 root = MODEL_MATRIX[3].xyz;
	float sc = length(MODEL_MATRIX[0].xyz);
	float ph = root.x * 0.37 + root.z * 0.23;
	vec3 sway = vec3(sin(TIME * 1.1 + ph), 0.0, cos(TIME * 0.9 + ph * 1.3)) * 0.05 * max(0.0, VERTEX.y - 1.0) * wind;
	float fl = sin(TIME * 3.0 + dot(VERTEX, vec3(3.1, 1.7, 2.3)) + hue * 6.28) * 0.035 * wind;
	VERTEX += sway + vec3(fl, fl * 0.5, -fl);
	vec3 r = MAIN_CAM_INV_VIEW_MATRIX[0].xyz;
	vec3 u = MAIN_CAM_INV_VIEW_MATRIX[1].xyz;
	VERTEX += inverse(mat3(MODEL_MATRIX)) * ((r * UV2.x + u * UV2.y) * sc);
}

void fragment() {
	vec2 auv = UV * 0.5 + vec2(mod(tile, 2.0), floor(tile / 2.0)) * 0.5;
	vec4 t = texture(leaf_atlas, auv);
	float a = clamp((t.r - 0.35) / 0.3, 0.0, 1.0);
	a = step(bayer4(FRAGCOORD.xy) + 0.01, a);
	if (a < 0.5) { discard; }
	vec3 base = mix(col_dark, col_mid, ao);
	base *= (0.82 + 0.36 * t.g) * (0.92 + 0.16 * hue);
	ALBEDO = base;
	ROUGHNESS = 1.0;
}

void light() {
	float ndl = dot(NORMAL, LIGHT);
	float ramp = smoothstep(-0.2, 0.5, ndl);
	vec3 lc = LIGHT_COLOR * ATTENUATION / PI;
	DIFFUSE_LIGHT += (0.2 + 0.8 * ramp) * lc;
	// sunlit crown: warm yellow-green highlight painted on top of the albedo
	float hi = smoothstep(0.35, 0.85, ndl) * ao;
	SPECULAR_LIGHT += col_light * hi * highlight * lc;
	// back-lit edges glow (light through the leaves)
	float rim = pow(1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0), 2.0) * clamp(dot(VIEW, -LIGHT) * 0.5 + 0.5, 0.0, 1.0);
	SPECULAR_LIGHT += col_light * rim * rim_glow * lc;
}
