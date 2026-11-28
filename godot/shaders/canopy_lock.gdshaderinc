// "Locked" tree projection. A canopy is a deep cloud of overlapping leaf cards; with a
// normal perspective camera, front cards slide over back cards as the camera moves
// (parallax), so a different set of leaves peeks through every frame and the tree looks
// re-generated. Here every vertex of a tree is projected as if it sat at the crown's
// depth: the tree moves on screen as one rigid painted image, while its real depth is
// kept, so front/back order and shadows stay correct. Whole trees still parallax
// against each other.
uniform float crown_y = 2.5; // height of the crown centre in the tree's local space

vec3 canopy_lock(vec3 v, mat4 modelview) {
	vec3 cv = (modelview * vec4(0.0, crown_y, 0.0, 1.0)).xyz;
	vec3 pv = (modelview * vec4(v, 1.0)).xyz;
	vec3 d = vec3(pv.xy * (pv.z / cv.z) - pv.xy, 0.0);
	return v + inverse(mat3(modelview)) * d;
}
