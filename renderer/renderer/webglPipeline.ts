import type { AvatarPoint, RenderMotionState } from '../types';

export interface WebGLPipelineHandle {
  uploadGeometry: (points: AvatarPoint[]) => void;
  updateColors: (points: AvatarPoint[]) => void;
  render: (
    t: number,
    p: RenderMotionState,
    w: number,
    h: number,
    scale: number,
    k: number
  ) => void;
  destroy: () => void;
}

const VERTEX_SHADER = `
 precision highp float;
 attribute vec4 position, color, shape, face, dynamics, motion;
 uniform vec4 rig, expression, eyes;
 uniform vec3 rotation;
 uniform vec4 viewport;
 uniform float focus;
 uniform float time;
 varying vec3 tint;
 varying float radius;
 void main(){
  float x=position.x,y=position.y,z=position.z-.99;
  float kind=position.w, power=1.;
  float phase=dynamics.z,rate=dynamics.w;
  if(kind==1.){
    float u=shape.x+eyes.x*sign(x),v=shape.y+eyes.y,tx=u/.15;
    float top=.002+.011*tx+.051*pow(max(0.,1.-tx*tx),.68);
    if(eyes.z>.92||v>top-(top+.017)*eyes.z||v<-.043+.025*eyes.z+.009*tx)power=0.;
    x+=eyes.x;y+=eyes.y;
  }else if(kind==2.){
    x+=shape.x*sin(time*rate*.329+phase);
    y+=shape.y*cos(time*.462+phase)*.8;
  }else if(kind==5.){
    x+=shape.x*sin(time*1.35+phase+y*2.4);
    y+=shape.y*cos(time*1.1+phase+x*2.1)*.65;
  }else if(kind==6.){
    x+=(rig.y-.026*rig.x)*shape.x+rig.z*shape.z;
    y+=rig.x*shape.y-.098*expression.w*face.x+expression.y*face.w;
    z+=face.y*rig.z-.047*expression.w*face.x;
  }else if(kind==7.){
    // Rigid head-mounted glasses: follow head rotation/zoom with zero lip/jaw distortion
  }else{
    x+=(rig.y-.026*rig.x)*shape.x+rig.z*shape.z;
    y+=rig.x*shape.y-.098*expression.w*face.x+expression.x*face.z*.013+expression.y*face.w-rig.w*shape.w;
    y+=kind>=3.?dynamics.x*rig.z*(1.-rig.w):expression.z*dynamics.y+dynamics.x*eyes.z;
    if(kind>=3.) y-=.035*(expression.w-rig.x);
    if(kind==4.) power=smoothstep(.105,.32,rig.x)*(1.-.91*rig.z);
    z+=face.y*rig.z+(kind==3.?.18*rig.w*abs(shape.w):0.)-.047*expression.w*face.x-.043*expression.x*face.z;
  }
  vec3 c=cos(rotation),s=sin(rotation);
  float X=x*c.x+z*s.x,Z=z*c.x-x*s.x,Y=y*c.y+Z*s.y;
  float zoom=1.+(Z*c.y-y*s.y)*.082;
  vec2 xy=vec2(X*c.z-Y*s.z,Y*c.z+X*s.z)*zoom;
  xy.y+=.175+focus-.008*sin(time*1.57);
  gl_Position=vec4(xy*viewport.xy+vec2(0.,.02),0.,1.);
  radius=motion.x*viewport.z*zoom;
  gl_PointSize=ceil(radius*5.7+1.);
  float amp=kind==2.?.35:(kind==5.?.14:(kind==7.?.055:.106));
  float light=1.+amp*sin(time*rate+phase)+.085*sin(10.*y+5.*x-time*2.15);
  tint=color.rgb*color.a*light*power*min(1.,radius*1.52)*viewport.w;
 }
`;

const FRAGMENT_SHADER = `
 precision mediump float;
 varying vec3 tint;
 varying float radius;
 void main(){
   vec2 xy=(gl_PointCoord-.5)*ceil(radius*5.7+1.);
   float d=dot(xy,xy);
   float lum=clamp(((radius+.55)*(radius+.55)-d)/(1.65*radius+.18),0.,1.);
   float haze=max(0.,1.-d/(8.*radius*radius+.35));
   gl_FragColor=vec4(tint*(lum+.206*haze*haze),1.);
 }
`;

const ATTR_FIELDS: Record<string, ReadonlyArray<keyof AvatarPoint>> = {
  position: ['x', 'y', 'z', 'kind'],
  shape: ['dx', 'dy', 'round', 'dy2'],
  face: ['jaw', 'fw', 'roll', 'smile'],
  dynamics: ['lid', 'brow', 'phase', 'rate'],
  motion: ['size'],
};

export function createWebGLPipeline(
  gl: WebGLRenderingContext,
  initialPoints: AvatarPoint[]
): WebGLPipelineHandle {
  const compileShader = (type: number, source: string) => {
    const s = gl.createShader(type);
    if (!s) throw new Error('WebGL shader creation failed');
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(s) || 'Shader compile error');
    }
    return s;
  };

  const prog = gl.createProgram();
  if (!prog) throw new Error('WebGL program creation failed');
  for (const [type, src] of [
    [gl.VERTEX_SHADER, VERTEX_SHADER],
    [gl.FRAGMENT_SHADER, FRAGMENT_SHADER],
  ] as const) {
    const s = compileShader(type, src);
    gl.attachShader(prog, s);
    gl.deleteShader(s);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) || 'Program link error');
  }
  gl.useProgram(prog);

  const buffers: Record<string, WebGLBuffer> = {};
  const attribs: Record<string, number> = {};
  for (const name of [...Object.keys(ATTR_FIELDS), 'color']) {
    const buf = gl.createBuffer();
    if (!buf) throw new Error('WebGL buffer failed');
    buffers[name] = buf;
    attribs[name] = gl.getAttribLocation(prog, name);
  }

  let count = 0;
  let colorArray = new Float32Array(0);

  function bindAttribute(name: string, data: Float32Array, usage: number) {
    const buf = buffers[name];
    const loc = attribs[name];
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    if (loc >= 0) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 0, 0);
    }
  }

  function updateColors(points: AvatarPoint[]) {
    if (colorArray.length !== points.length * 4) {
      colorArray = new Float32Array(points.length * 4);
      let idx = 0;
      for (const p of points) {
        colorArray[idx++] = p.red;
        colorArray[idx++] = p.green;
        colorArray[idx++] = p.blue;
        colorArray[idx++] = p.lum;
      }
      bindAttribute('color', colorArray, gl.DYNAMIC_DRAW);
      return;
    }
    let idx = 0;
    for (const p of points) {
      colorArray[idx++] = p.red;
      colorArray[idx++] = p.green;
      colorArray[idx++] = p.blue;
      colorArray[idx++] = p.lum;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.color);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, colorArray);
  }

  function uploadGeometry(points: AvatarPoint[]) {
    count = points.length;
    for (const [name, fields] of Object.entries(ATTR_FIELDS)) {
      const arr = new Float32Array(4 * count);
      for (let i = 0; i < count; i++) {
        const pt = points[i];
        for (let j = 0; j < fields.length; j++) {
          arr[i * 4 + j] = Number(pt[fields[j]]) || 0;
        }
      }
      bindAttribute(name, arr, gl.STATIC_DRAW);
    }
    updateColors(points);
  }

  uploadGeometry(initialPoints);

  gl.clearColor(0, 0, 0, 1);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);

  const uniforms = {
    rig: gl.getUniformLocation(prog, 'rig'),
    expression: gl.getUniformLocation(prog, 'expression'),
    eyes: gl.getUniformLocation(prog, 'eyes'),
    rotation: gl.getUniformLocation(prog, 'rotation'),
    viewport: gl.getUniformLocation(prog, 'viewport'),
    time: gl.getUniformLocation(prog, 'time'),
    focus: gl.getUniformLocation(prog, 'focus'),
  };

  return {
    uploadGeometry,
    updateColors,
    render(t, p, w, h, scale, k) {
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform4f(uniforms.rig, p.open, p.wide, p.pucker, p.seal);
      gl.uniform4f(uniforms.expression, p.bite, p.smile, p.raise, p.jaw ?? p.open);
      gl.uniform4f(uniforms.eyes, p.gazeX, p.gazeY, p.blink, 0);
      gl.uniform3f(uniforms.rotation, p.turn, p.pitch, p.roll);
      gl.uniform4f(uniforms.viewport, (2 * scale) / w, (2 * scale) / h, k, 1.08);
      gl.uniform1f(uniforms.time, t);
      gl.uniform1f(uniforms.focus, p.focus || 0);
      gl.drawArrays(gl.POINTS, 0, count);
    },
    destroy() {
      Object.values(buffers).forEach((b) => gl.deleteBuffer(b));
      gl.deleteProgram(prog);
    },
  };
}
