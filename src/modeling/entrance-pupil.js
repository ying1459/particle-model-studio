// Shift a physical entrance pupil parallel to the sensor. The compensating
// off-axis frustum keeps all points on the focal plane exactly registered.
export function sampleEntrance(camera,offset,focusDistance){
  if(!offset?.dx&&!offset?.dy)return;
  const {dx,dy}=offset;
  camera.translateX(dx);camera.translateY(dy);
  const p=camera.projectionMatrix.elements;
  p[8]-=dx*p[0]/focusDistance;
  p[9]-=dy*p[5]/focusDistance;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
