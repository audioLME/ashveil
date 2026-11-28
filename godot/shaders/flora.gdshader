// Flowers and stones: vertex colours, soft wrapped lighting, gentle wind sway
// for stems (UV.y = height factor; stones use sway = 0).
shader_type spatial;
render_mode cull_disabled, diffuse_lambert_wrap, specular_disabled;

uniform float sway = 1.0;
uniform float wind = 0.55;
uniform vec2 wind_dir = vec2(0.8, 0.6);
uniform float backlight = 0.3;
varying float h;

void vertex() {
	h = UV.y;
	if (sway > 0.0) {
		vec3 root = (MODEL_MATRIX * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
		vec2 wd = normalize(wind_dir);
		float s = sin(dot(root.xz, wd) * 0.45 + TIME * 1.9) * 0.35 + sin(TIME * 3.1 + root.x * 1.3) * 0.12;
		vec3 off = vec3(wd.x, 0.0, wd.y) * s * wind * h * h * sway * 0.3;
		VERTEX += inverse(mat3(MODEL_MATRIX)) * off;
	}
}

void fragment() {
	ALBEDO = COLOR.rgb;
	ROUGHNESS = 1.0;
	BACKLIGHT = COLOR.rgb * backlight * h;
}
