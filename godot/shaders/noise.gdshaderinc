// Shared noise + area data helpers for ground, grass and the vision overlay.
uniform sampler2D mat_tex : filter_linear, repeat_disable;   // r trail, g stone, b brush, a walkable
uniform sampler2D macro_tex : filter_linear, repeat_disable; // rgb painted grass colour, a stroke angle
uniform vec2 area_origin = vec2(-36.0, 38.0);
uniform vec2 area_size = vec2(72.0, 68.0);

float t_hash(vec2 p) { p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 19.19); return fract(p.x * p.y); }
vec2 t_grad(vec2 p) {
	p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
	return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}
// Gradient noise in [0,1] on a slightly rotated lattice: no square/grid artefacts
// (value noise lines up on the grid, which showed as blocky patches on the ground).
float t_noise(vec2 p) {
	p = mat2(vec2(0.8, 0.6), vec2(-0.6, 0.8)) * p;
	vec2 i = floor(p), f = fract(p);
	vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	float a = dot(t_grad(i), f);
	float b = dot(t_grad(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
	float c = dot(t_grad(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
	float d = dot(t_grad(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
	return clamp(0.5 + 0.75 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y), 0.0, 1.0);
}
// x = distance to nearest cell point, y = second nearest, z = cell id
vec3 t_voronoi(vec2 p) {
	vec2 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0, id = 0.0;
	for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
		vec2 g = vec2(float(x), float(y)); vec2 c = i + g;
		vec2 o = vec2(t_hash(c), t_hash(c + 17.3));
		float d = length(g + o - f);
		if (d < d1) { d2 = d1; d1 = d; id = t_hash(c + 3.7); } else if (d < d2) { d2 = d; }
	}
	return vec3(d1, d2, id);
}
vec2 area_uv(vec2 xz) { return (xz - area_origin) / area_size; }
vec4 mat_at(vec2 xz) {
	vec2 w = vec2(t_noise(xz * 0.21), t_noise(xz * 0.21 + 13.7)) - 0.5;
	return texture(mat_tex, area_uv(xz + w * 1.6));
}
