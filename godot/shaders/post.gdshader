// Full-screen pass: League-style fog of war (outside your vision the world is
// dimmed, desaturated and tinted cold) + vignette. Reconstructs each pixel's
// world position from depth and looks it up in the vision texture.
shader_type spatial;
render_mode unshaded, depth_draw_never, depth_test_disabled, cull_disabled, fog_disabled, shadows_disabled;

uniform sampler2D screen_tex : hint_screen_texture, filter_linear;
uniform sampler2D depth_tex : hint_depth_texture, filter_nearest;
uniform sampler2D vision_tex : filter_linear, repeat_disable;
uniform vec2 area_origin = vec2(-36.0, 38.0);
uniform vec2 area_size = vec2(72.0, 68.0);
uniform bool fow_enabled = true;
uniform float fow_dark = 0.42;
uniform vec3 fow_tint = vec3(0.10, 0.16, 0.24);
uniform float vignette = 0.55;

void vertex() {
	POSITION = vec4(VERTEX.xy, 1.0, 1.0);
}

void fragment() {
	vec3 col = texture(screen_tex, SCREEN_UV).rgb;
	if (fow_enabled) {
		float depth = texture(depth_tex, SCREEN_UV).x;
		vec3 ndc = vec3(SCREEN_UV * 2.0 - 1.0, depth);
		vec4 view = INV_PROJECTION_MATRIX * vec4(ndc, 1.0);
		view.xyz /= view.w;
		vec3 world = (INV_VIEW_MATRIX * vec4(view.xyz, 1.0)).xyz;
		vec2 uv = (world.xz - area_origin) / area_size;
		float vis = texture(vision_tex, uv).r;
		float l = dot(col, vec3(0.3, 0.59, 0.11));
		// keep some hue, and squash highlights so sunlit canopies don't turn into pale grey
		vec3 dim = mix(vec3(l), col, 0.45) * fow_dark / (1.0 + 1.6 * l) + fow_tint * l * 0.5;
		col = mix(dim, col, vis);
	}
	vec2 d = SCREEN_UV - 0.5;
	d.x *= 1.2;
	float v = smoothstep(0.82, 0.2, length(d));
	col *= mix(1.0 - vignette, 1.0, v);
	ALBEDO = col;
}
