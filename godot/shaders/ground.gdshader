// Painterly ground: pre-baked grass blotches + brush strokes, dirt trail with
// pebbles, plaza tiles, forest floor and contact darkening along the walls,
// plus slow cloud shadows. Lit by Godot (shadows, fog, GI all apply).
shader_type spatial;
render_mode diffuse_lambert_wrap, specular_disabled;
#include "res://shaders/noise.gdshaderinc"

uniform vec2 town = vec2(0.0, 90.0);
uniform float cloud = 0.14;
varying vec3 wpos;

void vertex() {
	wpos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	vec2 P = wpos.xz;
	float n0 = t_noise(P * 0.9) * 0.7 + t_noise(P * 2.1) * 0.3 - 0.5;
	vec4 m = mat_at(P);
	vec4 mac = texture(macro_tex, area_uv(P));
	float wd = smoothstep(0.36, 0.62, m.r + n0 * 0.3);
	float ws = smoothstep(0.42, 0.52, m.g + n0 * 0.2);
	float rim = smoothstep(0.2, 0.4, m.r + n0 * 0.3) * (1.0 - wd);

	// grass: painted blotches + soft brush dabs (gently elongated, low contrast)
	float ang = mac.a * 6.2831;
	vec2 sd = vec2(cos(ang), sin(ang));
	vec2 q = vec2(dot(P, sd), dot(P, vec2(-sd.y, sd.x)));
	float strokes = t_noise(vec2(q.x * 0.9, q.y * 2.2)) * 0.6 + t_noise(P * 2.7) * 0.4;
	vec3 col = mac.rgb * (0.94 + (strokes - 0.5) * 0.12);
	col *= 1.0 - rim * 0.16;
	col *= 1.0 - m.b * 0.35; // darker soil under tall grass

	if (wd > 0.002) {
		// soft painted soil: warm browns with a few dabs of green bleeding in
		vec3 dirt = mix(vec3(0.27, 0.17, 0.09), vec3(0.42, 0.28, 0.15), t_noise(P * 0.45) * 0.7 + t_noise(P * 1.7) * 0.3);
		dirt *= 0.93 + strokes * 0.1;
		vec3 vr = t_voronoi(P * 2.6);
		float peb = smoothstep(0.16, 0.08, vr.x) * step(0.93, vr.z);
		dirt = mix(dirt, vec3(0.5, 0.45, 0.38), peb * 0.5);
		dirt = mix(dirt, mac.rgb * 0.8, smoothstep(0.62, 0.8, t_noise(P * 1.1)) * 0.35);
		col = mix(col, dirt, wd);
	}
	if (ws > 0.002) {
		float tileZone = 1.0 - smoothstep(10.0, 11.0, length(P - town));
		vec3 stone;
		if (tileZone > 0.5) {
			vec2 tp = P * 0.95; tp.x += step(1.0, mod(floor(tp.y), 2.0)) * 0.5;
			vec2 tf = fract(tp), tid = floor(tp);
			float mortar = smoothstep(0.03, 0.07, tf.x) * smoothstep(0.97, 0.93, tf.x) * smoothstep(0.03, 0.07, tf.y) * smoothstep(0.97, 0.93, tf.y);
			vec3 tile = mix(vec3(0.42, 0.40, 0.36), vec3(0.58, 0.54, 0.47), t_hash(tid)) * (0.9 + t_noise(P * 3.0) * 0.15);
			tile *= 1.0 + (smoothstep(0.25, 0.05, tf.y) - smoothstep(0.75, 0.95, tf.y)) * 0.08;
			stone = mix(vec3(0.2, 0.19, 0.17), tile, mortar);
		} else {
			vec3 gv = t_voronoi(P * 4.2);
			stone = mix(vec3(0.3, 0.3, 0.29), vec3(0.5, 0.49, 0.45), gv.z) * (0.75 + 0.25 * smoothstep(0.0, 0.35, gv.y - gv.x));
		}
		col = mix(col, stone, ws);
	}
	// forest floor + contact darkening along the walls
	float walk = m.a;
	if (walk < 0.95) {
		vec3 forest = mac.rgb * vec3(0.42, 0.46, 0.4) * (0.75 + 0.5 * t_noise(P * 0.7));
		forest = mix(forest, vec3(0.16, 0.11, 0.07), smoothstep(0.6, 0.8, t_noise(P * 1.3)) * 0.5);
		col = mix(forest, col, smoothstep(0.2, 0.55, walk + n0 * 0.15));
	}
	col *= mix(0.6, 1.0, smoothstep(0.15, 0.9, walk));
	// drifting cloud shadows
	vec2 cp = P * 0.03 + TIME * vec2(0.012, 0.006);
	float cl = t_noise(cp) * 0.65 + t_noise(cp * 2.3 + 7.0) * 0.35;
	col *= 1.0 - smoothstep(0.52, 0.78, cl) * cloud;
	ALBEDO = col;
	ROUGHNESS = 1.0;
}
