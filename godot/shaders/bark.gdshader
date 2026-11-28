// Stylized bark: painted vertex colours with a soft toon light ramp.
// Uses the same locked projection as the leaves so branches stay inside the canopy.
shader_type spatial;
render_mode specular_disabled, cull_disabled;
#include "res://shaders/canopy_lock.gdshaderinc"

void vertex() {
	if (PROJECTION_MATRIX[3][3] < 0.5) { // not the sun's (orthographic) shadow pass
		VERTEX = canopy_lock(VERTEX, MODELVIEW_MATRIX);
	}
}

void fragment() {
	ALBEDO = COLOR.rgb;
	ROUGHNESS = 1.0;
}

void light() {
	float ramp = smoothstep(-0.25, 0.6, dot(NORMAL, LIGHT));
	DIFFUSE_LIGHT += (0.25 + 0.75 * ramp) * ATTENUATION * LIGHT_COLOR / PI;
}
