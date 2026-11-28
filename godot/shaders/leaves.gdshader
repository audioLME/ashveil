// Genshin-style canopy: camera-facing leaf cards with alpha-cut painted leaves.
// Normals point away from the crown centre (baked in the mesh), lighting uses a
// soft toon ramp, sunlit crowns get a bright yellow-green highlight, edges glow
// when back-lit, and the crown sways while individual cards flutter.
shader_type spatial;
render_mode cull_disabled, specular_disabled, alpha_to_coverage;

uniform sampler2D leaf_atlas : filter_linear_mipmap, hint_default_black;
uniform vec3 col_dark : source_color = vec3(0.12, 0.25, 0.17);
uniform vec3 col_mid : source_color = vec3(0.25, 0.48, 0.18);
uniform vec3 col_light : source_color = vec3(0.78, 0.88, 0.42);
// Wind is OFF: any motion made the dense overlapping leaf cards swap front/back and
// flicker. Leave at 0 unless the canopy is rebuilt (e.g. fewer, non-overlapping cards).
uniform float wind = 0.0;
uniform float wtime = 0.0; // set from the game clock (main.gd)
uniform float highlight = 0.3;
uniform float rim_glow = 0.25;

varying float ao;
varying float hue;
varying float tile;
varying float shadow;

void vertex() {
	ao = COLOR.r;
	hue = COLOR.g;
	tile = floor(COLOR.b * 4.0);
	vec3 root = MODEL_MATRIX[3].xyz;
	float sc = length(MODEL_MATRIX[0].xyz);
	// Wind is one slow wave travelling across the forest: neighbouring trees move almost
	// together. (Independent phases made the cards of overlapping crowns slide through
	// each other, constantly swapping which leaf is in front = flicker.)
	float ph = root.x * 0.05 + root.z * 0.035;
	// whole-crown sway (slow, same for every card of a tree, so depth order is kept)
	// rigid: every card of the crown shifts by the same amount, so overlapping cards can
	// never swap front/back (a height-scaled sway made neighbouring leaves "pop")
	vec3 sway = vec3(sin(wtime * 0.9 + ph), 0.0, cos(wtime * 0.7 + ph * 1.3)) * 0.06 * wind;
	VERTEX += sway;
	// Shadow pass detection: the shadow "camera" is somewhere else than the main one.
	shadow = distance(INV_VIEW_MATRIX[3].xyz, MAIN_CAM_INV_VIEW_MATRIX[3].xyz) > 0.01 ? 1.0 : 0.0;
	// Cards face whatever renders them: the camera in the colour pass, the sun in the
	// shadow pass (full-size, stable casters instead of thin slivers -> no shadow noise).
	vec3 r = INV_VIEW_MATRIX[0].xyz;
	vec3 u = INV_VIEW_MATRIX[1].xyz;
	// per-card flutter: a gentle rotation inside the screen plane only. Moving cards
	// toward/away from the camera made overlapping cards swap order -> flicker.
	float fl = sin(wtime * 1.6 + hue * 6.28) * 0.12 * wind * (1.0 - shadow);
	vec2 o = vec2(UV2.x * cos(fl) - UV2.y * sin(fl), UV2.x * sin(fl) + UV2.y * cos(fl));
	o *= 1.0 + 0.25 * shadow;
	VERTEX += inverse(mat3(MODEL_MATRIX)) * ((r * o.x + u * o.y) * sc);
}

void fragment() {
	vec2 auv = UV * 0.5 + vec2(mod(tile, 2.0), floor(tile / 2.0)) * 0.5;
	vec4 t = texture(leaf_atlas, auv);
	// hard alpha cut + MSAA alpha-to-coverage: stable, smooth leaf edges (the screen
	// space dither pattern crawled along moving leaf edges)
	// shadow casters are fuller blobs (lower cut) so shadow-map texels don't sparkle
	ALPHA = clamp((t.r - mix(0.3, 0.05, shadow)) / 0.4, 0.0, 1.0);
	ALPHA_SCISSOR_THRESHOLD = 0.5;
	ALPHA_ANTIALIASING_EDGE = 0.3;
	vec3 base = mix(col_dark, col_mid, ao);
	base *= (0.82 + 0.36 * t.g) * (0.92 + 0.16 * hue);
	ALBEDO = base;
	ROUGHNESS = 1.0;
}

void light() {
	float ndl = dot(NORMAL, LIGHT);
	float ramp = smoothstep(-0.2, 0.5, ndl);
	// No per-leaf sun self-shadowing: leaf cards shadowing the cards right behind them
	// flip on/off as the wind moves them and leaves seem to "change". The crown's
	// spherical normals + ao already give the painted light/dark sides.
	float att = LIGHT_IS_DIRECTIONAL ? mix(0.85, 1.0, ATTENUATION) : ATTENUATION;
	vec3 lc = LIGHT_COLOR * att / PI;
	DIFFUSE_LIGHT += (0.2 + 0.8 * ramp) * lc;
	// sunlit crown: warm yellow-green highlight painted on top of the albedo
	float hi = smoothstep(0.35, 0.85, ndl) * ao;
	SPECULAR_LIGHT += col_light * hi * highlight * lc;
	// back-lit edges glow (light through the leaves)
	float rim = pow(1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0), 2.0) * clamp(dot(VIEW, -LIGHT) * 0.5 + 0.5, 0.0, 1.0);
	SPECULAR_LIGHT += col_light * rim * rim_glow * lc;
}
