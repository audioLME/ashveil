// Stylized bark: painted vertex colours with a soft toon light ramp.
shader_type spatial;
render_mode specular_disabled;

void fragment() {
	ALBEDO = COLOR.rgb;
	ROUGHNESS = 1.0;
}

void light() {
	float ramp = smoothstep(-0.25, 0.6, dot(NORMAL, LIGHT));
	DIFFUSE_LIGHT += (0.25 + 0.75 * ramp) * ATTENUATION * LIGHT_COLOR / PI;
}
