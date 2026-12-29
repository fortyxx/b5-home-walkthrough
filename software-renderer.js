import * as THREE from 'three';

// A deliberately small, opaque-surface renderer for this static walkthrough.
// It uses the SAME Three scene and cameras. It does not emulate WebGL render
// targets, textures, environment maps, real shadows, or transparency.
const EPS = 1e-9;
const CLIP_ORDER = [4, 5, 0, 1, 2, 3];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x01020304]).buffer)[0] === 4;
const rgba32 = (r, g, b) => LITTLE_ENDIAN
  ? ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0
  : ((r << 24) | (g << 16) | (b << 8) | 255) >>> 0;
const planeDistance = (p, i, plane) => {
  const w = p[i + 3];
  switch (plane) {
    case 0: return w + p[i];
    case 1: return w - p[i];
    case 2: return w + p[i + 1];
    case 3: return w - p[i + 1];
    case 4: return w + p[i + 2];
    default: return w - p[i + 2];
  }
};
const outcode = (x, y, z, w) =>
  (x < -w ? 1 : 0) | (x > w ? 2 : 0) |
  (y < -w ? 4 : 0) | (y > w ? 8 : 0) |
  (z < -w ? 16 : 0) | (z > w ? 32 : 0);

export class SoftwareRenderer {
  constructor() {
    this.domElement = document.createElement('canvas');
    this.domElement.setAttribute('aria-label', '住宅三維漫遊，相容顯示模式');
    this.domElement.style.display = 'block';
    this.domElement.style.touchAction = 'none';
    this.context = this.domElement.getContext('2d', {alpha: false, desynchronized: true});
    if (!this.context) throw new Error('Canvas 2D is unavailable');
    this.isSoftwareRenderer = true;
    this.shadowMap = {enabled: false, type: 0};
    this.info = {render: {calls: 0, triangles: 0, frame: 0}};
    this.outputColorSpace = THREE.SRGBColorSpace;
    this.toneMapping = THREE.ACESFilmicToneMapping;
    this.toneMappingExposure = 1;
    this._pixelRatio = 1;
    this._width = this._height = 1;
    this._lastRender = -Infinity;
    this._cache = new WeakMap();
    this._image = null;
    this._pixels = null;
    this._depth = null;
    this._screenPoints = new Float64Array(36);
    this._viewProjection = new THREE.Matrix4();
    this._normalMatrix = new THREE.Matrix3();
    this._clipA = new Float64Array(48);
    this._clipB = new Float64Array(48);
    this._cameraPosition = new THREE.Vector3();
    this._temp = new THREE.Vector3();
    this._lights = [];
  }

  setPixelRatio(value) {
    this._pixelRatio = Number.isFinite(value) && value > 0 ? value : 1;
    this.setSize(this._width, this._height);
  }

  setSize(width, height) {
    this._width = Math.max(1, Math.round(width));
    this._height = Math.max(1, Math.round(height));
    // Limit fill cost on high-DPI displays; CSS still occupies the full viewport.
    const ratio = Math.min(this._pixelRatio, 1,
      Math.sqrt(307200 / (this._width * this._height)),
      800 / Math.max(this._width, this._height));
    this.domElement.width = Math.max(1, Math.round(this._width * ratio));
    this.domElement.height = Math.max(1, Math.round(this._height * ratio));
    this.domElement.style.width = `${this._width}px`;
    this.domElement.style.height = `${this._height}px`;
    this._image = this.context.createImageData(this.domElement.width, this.domElement.height);
    this._pixels = new Uint32Array(this._image.data.buffer,
      this._image.data.byteOffset, this.domElement.width * this.domElement.height);
    this._depth = new Float32Array(this.domElement.width * this.domElement.height);
    this._lastRender = -Infinity;
  }

  _getGeometry(mesh) {
    const geometry = mesh.geometry;
    const position = geometry?.getAttribute('position');
    if (!position) return null;
    const normal = geometry.getAttribute('normal');
    const index = geometry.index;
    const cached = this._cache.get(mesh);
    if (cached && cached.geometry === geometry && cached.positionVersion === position.version &&
        cached.normalVersion === normal?.version && cached.indexVersion === index?.version &&
        cached.matrix.equals(mesh.matrixWorld) && cached.start === geometry.drawRange.start &&
        cached.count === geometry.drawRange.count) return cached;

    const positions = [], faces = [], materialIndices = [];
    const sourceCount = index ? index.count : position.count;
    const start = Math.max(0, geometry.drawRange.start || 0);
    const end = Math.min(sourceCount, start + geometry.drawRange.count);
    const normalMatrix = this._normalMatrix.getNormalMatrix(mesh.matrixWorld);
    const mirrored = mesh.matrixWorld.determinant() < 0 ? -1 : 1;
    const worldVertex = (i) => {
      const v = this._temp.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      const a = [v.x, v.y, v.z, 0, 0, 0];
      if (normal) {
        v.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
        a[3] = v.x; a[4] = v.y; a[5] = v.z;
      }
      return a;
    };
    const midpoint = (a, b) => a.map((x, i) => (x + b[i]) * .5);
    const edgeLengthSquared = (a, b) => (a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2;
    const emit = (a, b, c, materialIndex, depth = 0) => {
      // Subdivision improves point-light sampling on large walls and floors.
      // Visibility itself is resolved per pixel by the depth buffer.
      const ab = edgeLengthSquared(a,b), bc = edgeLengthSquared(b,c), ca = edgeLengthSquared(c,a);
      if (Math.max(ab,bc,ca) > 1.44 && depth < 9) {
        if (ab >= bc && ab >= ca) {
          const m = midpoint(a,b); emit(a,m,c,materialIndex,depth+1); emit(m,b,c,materialIndex,depth+1);
        } else if (bc >= ca) {
          const m = midpoint(b,c); emit(a,b,m,materialIndex,depth+1); emit(a,m,c,materialIndex,depth+1);
        } else {
          const m = midpoint(c,a); emit(a,b,m,materialIndex,depth+1); emit(m,b,c,materialIndex,depth+1);
        }
        return;
      }
      const ux=b[0]-a[0], uy=b[1]-a[1], uz=b[2]-a[2];
      const vx=c[0]-a[0], vy=c[1]-a[1], vz=c[2]-a[2];
      let fx=(uy*vz-uz*vy)*mirrored, fy=(uz*vx-ux*vz)*mirrored, fz=(ux*vy-uy*vx)*mirrored;
      const fl=Math.hypot(fx,fy,fz); if(fl<EPS) return;
      fx/=fl; fy/=fl; fz/=fl;
      let nx=a[3]+b[3]+c[3], ny=a[4]+b[4]+c[4], nz=a[5]+b[5]+c[5];
      const nl=Math.hypot(nx,ny,nz);
      if(nl>EPS){nx/=nl;ny/=nl;nz/=nl;}else{nx=fx;ny=fy;nz=fz;}
      positions.push(a[0],a[1],a[2],b[0],b[1],b[2],c[0],c[1],c[2]);
      faces.push((a[0]+b[0]+c[0])/3,(a[1]+b[1]+c[1])/3,(a[2]+b[2]+c[2])/3,nx,ny,nz,fx,fy,fz);
      materialIndices.push(materialIndex);
    };
    for(let i=start;i+2<end;i+=3){
      let materialIndex=0;
      if(Array.isArray(mesh.material)){
        const group=geometry.groups.find(g=>i>=g.start&&i<g.start+g.count);
        if(!group) continue;
        materialIndex=group.materialIndex||0;
      }
      emit(worldVertex(index?index.getX(i):i),worldVertex(index?index.getX(i+1):i+1),worldVertex(index?index.getX(i+2):i+2),materialIndex);
    }
    const result={geometry,positionVersion:position.version,normalVersion:normal?.version,indexVersion:index?.version,
      matrix:mesh.matrixWorld.clone(),start:geometry.drawRange.start,count:geometry.drawRange.count,
      positions:new Float32Array(positions),faces:new Float32Array(faces),materialIndices,
      projected:new Float64Array(positions.length/3*4),codes:new Uint8Array(positions.length/3),triangleCount:faces.length/9};
    this._cache.set(mesh,result);
    return result;
  }

  _collectLights(scene) {
    const lights=this._lights; lights.length=0;
    scene.traverseVisible(light=>{
      if(!light.isLight||light.intensity<=0) return;
      const l={r:light.color.r,g:light.color.g,b:light.color.b,intensity:light.intensity};
      const e=light.matrixWorld.elements;
      l.x=e[12];l.y=e[13];l.z=e[14];
      if(light.isHemisphereLight){
        l.type='hemi';l.gr=light.groundColor.r;l.gg=light.groundColor.g;l.gb=light.groundColor.b;
        const d=Math.hypot(l.x,l.y,l.z)||1;l.x/=d;l.y/=d;l.z/=d;
      }else if(light.isAmbientLight){l.type='ambient';}
      else if(light.isDirectionalLight||light.isSpotLight){
        light.target.updateWorldMatrix(true,false);
        const t=light.target.matrixWorld.elements;
        const d=Math.hypot(l.x-t[12],l.y-t[13],l.z-t[14])||1;
        l.dx=(l.x-t[12])/d;l.dy=(l.y-t[13])/d;l.dz=(l.z-t[14])/d;
        l.type=light.isSpotLight?'spot':'directional';
        if(light.isSpotLight){l.outer=Math.cos(light.angle);l.inner=Math.cos(light.angle*(1-light.penumbra));}
      }else if(light.isPointLight){l.type='point';}else return;
      l.distance=light.distance||0;l.decay=light.decay??2;
      lights.push(l);
    });
  }

  _color(material, f, offset, flip, scene) {
    const x=f[offset],y=f[offset+1],z=f[offset+2];
    const nx=f[offset+3]*flip,ny=f[offset+4]*flip,nz=f[offset+5]*flip;
    const base=.035+Math.min(scene.environmentIntensity||0,.6)*.12;
    let r=base,g=base,b=base;
    if(material.isMeshBasicMaterial){r=g=b=1;}else{
      for(const l of this._lights){
        if(l.type==='hemi'){
          const h=clamp((nx*l.x+ny*l.y+nz*l.z+1)*.5,0,1),s=l.intensity*.42;
          r+=(l.gr+(l.r-l.gr)*h)*s;g+=(l.gg+(l.g-l.gg)*h)*s;b+=(l.gb+(l.b-l.gb)*h)*s;
          continue;
        }
        let amount;
        if(l.type==='ambient') amount=l.intensity*.5;
        else if(l.type==='directional') amount=Math.max(0,nx*l.dx+ny*l.dy+nz*l.dz)*l.intensity*.24;
        else{
          const dx=l.x-x,dy=l.y-y,dz=l.z-z,d2=dx*dx+dy*dy+dz*dz,d=Math.sqrt(d2);
          if(l.distance&&d>=l.distance) continue;
          let a=Math.max(0,(nx*dx+ny*dy+nz*dz)/Math.max(d,.001));
          if(l.type==='spot'){
            const cone=(dx*l.dx+dy*l.dy+dz*l.dz)/Math.max(d,.001);
            let s=clamp((cone-l.outer)/Math.max(l.inner-l.outer,.0001),0,1);
            a*=s*s*(3-2*s);
          }
          const cutoff=l.distance?Math.max(0,1-(d/l.distance)**4)**2:1;
          amount=a*Math.min(5,l.intensity/Math.max(.16,d**l.decay))*.34*cutoff;
        }
        r+=l.r*amount;g+=l.g*amount;b+=l.b*amount;
      }
    }
    const color=material.color||{r:.75,g:.75,b:.75};
    const emissive=material.emissive||{r:0,g:0,b:0},em=material.emissiveIntensity??1;
    const exposure=Math.max(.05,this.toneMappingExposure||1);
    const channel=v=>{
      v=Math.max(0,v*exposure);
      if(this.toneMapping!==THREE.NoToneMapping) v=clamp((v*(2.51*v+.03))/(v*(2.43*v+.59)+.14),0,1);
      v=v<=.0031308?v*12.92:1.055*Math.pow(v,1/2.4)-.055;
      return clamp(Math.round(v*255),0,255);
    };
    const rr=channel(color.r*r+emissive.r*em),gg=channel(color.g*g+emissive.g*em),bb=channel(color.b*b+emissive.b*em);
    return rgba32(rr,gg,bb);
  }

  // Sutherland-Hodgman in homogeneous clip space: clipping BEFORE division
  // is essential when the eye is very close to, or crosses, a triangle.
  _clip(projected, offset, mask) {
    let src=this._clipA,dst=this._clipB,count=3;
    for(let i=0;i<12;i++)src[i]=projected[offset+i];
    for(const plane of CLIP_ORDER){
      if(!(mask&(1<<plane)))continue;
      let out=0,previous=(count-1)*4,pd=planeDistance(src,previous,plane);
      for(let i=0;i<count;i++){
        const current=i*4,cd=planeDistance(src,current,plane),pin=pd>=0,cin=cd>=0;
        if(pin!==cin){
          const t=clamp(pd/(pd-cd),0,1),j=out++*4;
          for(let k=0;k<4;k++)dst[j+k]=src[previous+k]+(src[current+k]-src[previous+k])*t;
        }
        if(cin){const j=out++*4;for(let k=0;k<4;k++)dst[j+k]=src[current+k];}
        previous=current;pd=cd;
      }
      if(out<3)return null;
      count=out;const swap=src;src=dst;dst=swap;
    }
    return {data:src,count};
  }

  _rasterize(points, ia, ib, ic, color) {
    const x0=points[ia],y0=points[ia+1],z0=points[ia+2];
    let x1=points[ib],y1=points[ib+1],z1=points[ib+2];
    let x2=points[ic],y2=points[ic+1],z2=points[ic+2];
    let area=(x1-x0)*(y2-y0)-(y1-y0)*(x2-x0);
    if(Math.abs(area)<1e-10)return false;
    if(area<0){
      [x1,x2]=[x2,x1];[y1,y2]=[y2,y1];[z1,z2]=[z2,z1];area=-area;
    }
    const width=this.domElement.width,height=this.domElement.height;
    const minX=Math.max(0,Math.ceil(Math.min(x0,x1,x2)-.5));
    const maxX=Math.min(width-1,Math.floor(Math.max(x0,x1,x2)-.5));
    const minY=Math.max(0,Math.ceil(Math.min(y0,y1,y2)-.5));
    const maxY=Math.min(height-1,Math.floor(Math.max(y0,y1,y2)-.5));
    if(minX>maxX||minY>maxY)return false;

    // Edge functions are unnormalised barycentric coordinates. Their values
    // and the NDC depth plane advance with additions in the inner pixel loop.
    const a0=y1-y2,b0=x2-x1,c0=x1*y2-x2*y1;
    const a1=y2-y0,b1=x0-x2,c1=x2*y0-x0*y2;
    const a2=y0-y1,b2=x1-x0,c2=x0*y1-x1*y0;
    const px=minX+.5,py=minY+.5,inverseArea=1/area;
    let row0=a0*px+b0*py+c0,row1=a1*px+b1*py+c1,row2=a2*px+b2*py+c2;
    const dzdx=(a0*z0+a1*z1+a2*z2)*inverseArea;
    const dzdy=(b0*z0+b1*z1+b2*z2)*inverseArea;
    let rowDepth=(row0*z0+row1*z1+row2*z2)*inverseArea;
    const pixels=this._pixels,depth=this._depth;
    // This small numerical tolerance closes shared edges without strokes or AA.
    const edgeTolerance=-1e-7;
    for(let y=minY;y<=maxY;y++){
      let e0=row0,e1=row1,e2=row2,z=rowDepth,index=y*width+minX;
      for(let x=minX;x<=maxX;x++,index++){
        if(e0>=edgeTolerance&&e1>=edgeTolerance&&e2>=edgeTolerance&&z<depth[index]){
          depth[index]=z;pixels[index]=color;
        }
        e0+=a0;e1+=a1;e2+=a2;z+=dzdx;
      }
      row0+=b0;row1+=b1;row2+=b2;rowDepth+=dzdy;
    }
    return true;
  }

  render(scene,camera) {
    const now=typeof performance!=='undefined'?performance.now():Date.now();
    if(now-this._lastRender<1000/15)return;
    this._lastRender=now;
    scene.updateMatrixWorld();camera.updateWorldMatrix(true,false);
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    this._viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    this._cameraPosition.setFromMatrixPosition(camera.matrixWorld);
    this._collectLights(scene);
    const pmat=this._viewProjection.elements,eye=this._cameraPosition;
    if(!this._image)this.setSize(this._width,this._height);
    const width=this.domElement.width,height=this.domElement.height,hw=width*.5,hh=height*.5;
    const background=scene.background?.isColor?scene.background.getHex(THREE.SRGBColorSpace):0xe7ece5;
    this._pixels.fill(rgba32(background>>>16,(background>>>8)&255,background&255));
    this._depth.fill(Infinity);
    let triangles=0,calls=0;
    scene.traverseVisible(mesh=>{
      if(!mesh.isMesh||!camera.layers.test(mesh.layers))return;
      const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
      if(materials.every(m=>!m||!m.visible||m.opacity===0||(m.transparent&&m.opacity<.8)))return;
      const c=this._getGeometry(mesh);if(!c)return;
      const v=c.positions,p=c.projected,codes=c.codes,f=c.faces;
      for(let i=0,j=0,k=0;i<v.length;i+=3,j+=4,k++){
        const x=v[i],y=v[i+1],z=v[i+2];
        const xx=pmat[0]*x+pmat[4]*y+pmat[8]*z+pmat[12];
        const yy=pmat[1]*x+pmat[5]*y+pmat[9]*z+pmat[13];
        const zz=pmat[2]*x+pmat[6]*y+pmat[10]*z+pmat[14];
        const ww=pmat[3]*x+pmat[7]*y+pmat[11]*z+pmat[15];
        p[j]=xx;p[j+1]=yy;p[j+2]=zz;p[j+3]=ww;codes[k]=outcode(xx,yy,zz,ww);
      }
      let meshDrawn=false;
      for(let i=0,fo=0,vo=0,po=0;i<c.triangleCount;i++,fo+=9,vo+=3,po+=12){
        const a=codes[vo],b=codes[vo+1],d=codes[vo+2];if(a&b&d)continue;
        const material=materials[c.materialIndices[i]];
        if(!material||!material.visible||material.opacity===0||(material.transparent&&material.opacity<.8))continue;
        const facing=f[fo+6]*(eye.x-f[fo])+f[fo+7]*(eye.y-f[fo+1])+f[fo+8]*(eye.z-f[fo+2]);
        if(material.side===THREE.FrontSide&&facing<=0)continue;
        if(material.side===THREE.BackSide&&facing>=0)continue;
        let data=p,offset=po,count=3;
        const mask=a|b|d;
        if(mask){const clipped=this._clip(p,po,mask);if(!clipped)continue;data=clipped.data;offset=0;count=clipped.count;}
        const pts=this._screenPoints;
        let valid=true,minx=Infinity,miny=Infinity,maxx=-Infinity,maxy=-Infinity;
        for(let j=0;j<count;j++){
          const k=offset+j*4,w=data[k+3];
          if(w<=EPS||!Number.isFinite(w)){valid=false;break;}
          const x=(data[k]/w+1)*hw,y=(1-data[k+1]/w)*hh,z=data[k+2]/w;
          if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z)){valid=false;break;}
          pts[j*3]=x;pts[j*3+1]=y;pts[j*3+2]=z;
          minx=Math.min(minx,x);maxx=Math.max(maxx,x);miny=Math.min(miny,y);maxy=Math.max(maxy,y);
        }
        if(!valid||maxx<0||minx>width||maxy<0||miny>height)continue;
        const color=this._color(material,f,fo,facing<0?-1:1,scene);
        // A clipped triangle is a convex polygon; a fan preserves its depth.
        for(let j=1;j<count-1;j++){
          if(this._rasterize(pts,0,j*3,(j+1)*3,color)){triangles++;meshDrawn=true;}
        }
      }
      if(meshDrawn)calls++;
    });
    this.context.putImageData(this._image,0,0);
    this.info.render.calls=calls;this.info.render.triangles=triangles;this.info.render.frame++;
  }

  dispose(){this._cache=new WeakMap();this._image=this._pixels=this._depth=null;}
}
