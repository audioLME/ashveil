// Fluffy tree canopies (MultiMesh). Soft "cotton ball" normals are baked into
// the mesh; this adds a gentle canopy sway and light bleeding through leaves.
shader_type spatial;
render_mode diffuse_lambert_wrap, specular_disabled;

uniform float sway = 1.0;
varying float leaf;

void vertex() {
	leaf = COLOR.a;
	vec3 root = (MODEL_MATRIX * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
	float sw = max(0.0, VERTEX.y - 1.3) * leaf;
	float ph = root.x * 0.37 + root.z * 0.23;
	VERTEX.x += sin(TIME * 1.1 + ph) * 0.045 * sw * sway;
	VERTEX.z += cos(TIME * 0.9 + ph * 1.3) * 0.035 * sw * sway;
}

void fragment() {
	ALBEDO = COLOR.rgb;
	ROUGHNESS = 1.0;
	BACKLIGHT = COLOR.rgb * 0.4 * leaf;
}
