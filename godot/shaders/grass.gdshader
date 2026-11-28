// Ghibli-style grass (MultiMesh): carpet, tufts, tall blades, clover, rosettes, brush.
// Wind is computed in world space and brought back into each plant's local space,
// the lighting normal is forced straight up so the field reads soft instead of
// shimmering, and every blade takes the colour of the ground it grows from.
// Units push the grass aside. (Techniques adapted from cortiz2894/stylized-components, MIT.)
shader_type spatial;
render_mode cull_disabled, diffuse_lambert_wrap, specular_disabled;
#include "res://shaders/noise.gdshaderinc"

uniform float wind = 0.55;
uniform float wind_mul = 1.0;
uniform vec2 wind_dir = vec2(0.8, 0.6);
uniform vec4 pushers[8];
uniform float root_mul = 0.6;
uniform float tip_mul = 1.12;
uniform float backlight = 0.35;
uniform vec3 tint = vec3(1.0);
varying vec3 gcol;
varying float gh;

void vertex() {
	vec3 root = (MODEL_MATRIX * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
	float h = UV.y;
	float hm = h * h;
	float phase = UV.x * 6.2831;
	vec2 wd = normalize(wind_dir);
	float gust = t_noise(root.xz * 0.06 - wd * TIME * 0.35);
	float sway = sin(dot(root.xz, wd) * 0.45 + TIME * 1.9 + phase * 0.3) * 0.35 + sin(dot(root.xz, wd) * 1.3 + TIME * 3.1 + phase) * 0.15;
	vec2 w2 = wd * (gust * 1.2 + sway) * wind * wind_mul;
	vec3 offw = vec3(w2.x, -length(w2) * 0.2, w2.y) * hm * 0.55;
	for (int i = 0; i < 8; i++) {
		vec4 pu = pushers[i];
		if (pu.z <= 0.0) { continue; }
		vec2 d = root.xz - pu.xy;
		float dl = length(d);
		float f = 1.0 - smoothstep(pu.z * 0.4, pu.z, dl);
		offw.xz += d / max(dl, 0.001) * f * hm * 0.6;
		offw.y -= f * h * 0.35;
	}
	VERTEX += inverse(mat3(MODEL_MATRIX)) * offw;
	vec3 base = texture(macro_tex, area_uv(root.xz)).rgb;
	vec4 m = texture(mat_tex, area_uv(root.xz));
	vec3 c = mix(base * root_mul, base * tip_mul + vec3(0.03, 0.035, -0.01), pow(h, 1.3));
	c *= tint * COLOR.rgb;
	gcol = mix(c, vec3(0.34, 0.29, 0.16), m.r * 0.18);
	gh = h;
}

void fragment() {
	NORMAL = normalize((VIEW_MATRIX * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
	ALBEDO = gcol;
	ROUGHNESS = 1.0;
	BACKLIGHT = gcol * gh * backlight;
}
