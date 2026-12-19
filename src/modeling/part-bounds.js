import { Box3, Matrix4, Vector3, Quaternion } from 'three';

// Fit all eight corners in the current orbit direction. Using only the
// largest dimension cuts corners on rolled views and over-zooms long rows.
export function frameBounds(box,position,target,fov,aspect,upAxis=new Vector3(0,1,0)){
  if(box.isEmpty())return null;
  const center=box.getCenter(new Vector3());
  const back=position.clone().sub(target);
  if(back.lengthSq()<1e-10)back.set(0,0,1);
  back.normalize();
  const right=new Vector3().crossVectors(upAxis,back);
  if(right.lengthSq()<1e-10)right.set(1,0,0);
  right.normalize();
  const up=back.clone().cross(right),p=new Vector3();
  const tangent=Math.tan(fov*Math.PI/360);
  let distance=.04;
  for(let i=0;i<8;i++){
    p.set(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z).sub(center);
    const radius=Math.max(Math.abs(p.dot(right))/Math.max(aspect,.01),Math.abs(p.dot(up)));
    distance=Math.max(distance,p.dot(back)+1.12*radius/tangent);
  }
  return {target:center.toArray(),position:center.clone().addScaledVector(back,distance).toArray()};
}

// A world AABB of a rotated local AABB inflates an entire array. Use the
// actual members so snapping to the top or placing adjacent parts doesn't
// leave phantom gaps. Do not count handles or the lamp's billboard.
// A rig and a stage/backdrop can be bundled in one imported asset. Only
// the explicit body framing tool measures skin and bone attachments. Full
// part focus, picking, placement, rendering and export keep the entire set.
function articulated(node,root){
  if(node.isSkinnedMesh)return true;
  for(let p=node.parent;p&&p!==root;p=p.parent)if(p.isBone)return true;
  return false;
}

export function partBounds(root,{fast=false,local=false,body=false}={}){
  const box=new Box3(),point=new Vector3(),matrix=new Matrix4(),corner=new Box3();
  root.updateWorldMatrix(true,true);
  const axes=local?new Matrix4().compose(root.getWorldPosition(new Vector3()),root.getWorldQuaternion(new Quaternion()),new Vector3(1,1,1)).invert():null;
  root.traverseVisible(node=>{
    const geo=node.geometry,attr=geo?.attributes?.position;
    if(!node.isMesh||node.userData.helper||!attr)return;
    if(body&&!articulated(node,root))return;
    if(node.isSkinnedMesh)node.skeleton.update();
    // The vegetation envelope is already computed once when the tile is
    // built. Avoid expanding every blade during framing and hover checks.
    if(fast&&node.isInstancedMesh&&node.userData.groundCover&&node.boundingBox){
      matrix.copy(node.matrixWorld);
      if(axes)matrix.premultiply(axes);
      box.union(corner.copy(node.boundingBox).applyMatrix4(matrix));return;
    }
    const count=node.isInstancedMesh?node.count:1;
    for(let i=0;i<count;i++){
      if(node.isInstancedMesh){
        node.getMatrixAt(i,matrix);matrix.premultiply(node.matrixWorld);
      }else matrix.copy(node.matrixWorld);
      if(axes)matrix.premultiply(axes);
      if(fast&&!node.isSkinnedMesh&&!node.morphTargetInfluences&&attr.count*count>20000){
        if(!geo.boundingBox)geo.computeBoundingBox();
        box.union(corner.copy(geo.boundingBox).applyMatrix4(matrix));
      }else{
        for(let j=0;j<attr.count;j++){
          if(node.isSkinnedMesh||node.morphTargetInfluences)node.getVertexPosition(j,point);
          else point.fromBufferAttribute(attr,j);
          box.expandByPoint(point.applyMatrix4(matrix));
        }
      }
    }
  });
  if(body&&box.isEmpty())return partBounds(root,{fast,local});
  return box;
}
