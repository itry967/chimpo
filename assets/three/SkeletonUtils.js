// three.js examples/jsm/utils/SkeletonUtils.js (r150) の clone 部分。
// SkinnedMesh は Object3D.clone() だけでは骨格を共有してしまうため、各馬用に骨格を結び直す。
function parallelTraverse(a, b, callback) {
	callback(a, b);
	for (let i = 0; i < a.children.length; i++) parallelTraverse(a.children[i], b.children[i], callback);
}

function clone(source) {
	const sourceLookup = new Map();
	const cloneLookup = new Map();
	const cloned = source.clone();
	parallelTraverse(source, cloned, (sourceNode, clonedNode) => {
		sourceLookup.set(clonedNode, sourceNode);
		cloneLookup.set(sourceNode, clonedNode);
	});
	cloned.traverse(node => {
		if (!node.isSkinnedMesh) return;
		const sourceMesh = sourceLookup.get(node);
		const sourceBones = sourceMesh.skeleton.bones;
		node.skeleton = sourceMesh.skeleton.clone();
		node.bindMatrix.copy(sourceMesh.bindMatrix);
		node.skeleton.bones = sourceBones.map(bone => cloneLookup.get(bone));
		node.bind(node.skeleton, node.bindMatrix);
	});
	return cloned;
}

export const SkeletonUtils = { clone };
