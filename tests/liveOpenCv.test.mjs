import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {prepareGarment} from '../src/tryon/garmentCv.ts';
import {readGarmentProfile} from '../src/tryon/schema.ts';
const {cv}=await new Promise(resolve=>createRequire(import.meta.url)('@techstark/opencv-js').then(cv=>resolve({cv})));
function fixture(kind='top'){
 const width=100,height=140,rgba=new Uint8ClampedArray(width*height*4),parts=new Uint8ClampedArray(rgba.length);
 for(let y=15;y<130;y++)for(let x=25;x<75;x++){
  if(kind==='pants'&&y>55&&x>44&&x<55)continue;
  const i=(y*width+x)*4;rgba.set([80,120,210,255],i);parts.set([0,255,0,255],i);
 }
 return{width,height,rgba,parts,kind,removeBackground:true};
}

test('actual OpenCV prepares a reusable cutout and serializable source anchors',()=>{
 const input=fixture(),before=input.rgba.slice(),result=prepareGarment(cv,input);
 assert.equal(result.rgba.length,input.rgba.length);assert.deepEqual(input.rgba,before);
 assert.deepEqual(readGarmentProfile(JSON.parse(JSON.stringify(result.profile))),result.profile);
 assert.equal(result.rgba[3],0);assert.equal(result.rgba[(50*100+50)*4+3],255);
});

test('alpha holes and separated trouser legs survive contour cleanup',()=>{
 const input=fixture('pants'),result=prepareGarment(cv,input);
 assert.equal(result.rgba[(100*100+50)*4+3],0);
 assert.ok(result.profile.crotch);assert.equal(result.profile.kind,'pants');
 const collar=fixture();for(let y=15;y<35;y++)for(let x=40;x<60;x++)collar.rgba[(y*100+x)*4+3]=0;
 assert.equal(prepareGarment(cv,collar).rgba[(25*100+50)*4+3],0);
});

test('a painted neck opening clears source alpha without deleting the collar rim',()=>{
 const input=fixture();input.parts.set([255,0,255,255],(30*100+50)*4);
 const output=prepareGarment(cv,input);
 assert.equal(output.rgba[(30*100+50)*4+3],0);
 assert.equal(output.rgba[(30*100+51)*4+3],255);
});

test('empty/malformed silhouettes fail explicitly and repeated operations release Mats',()=>{
 const empty=fixture();empty.rgba.fill(0);assert.throws(()=>prepareGarment(cv,empty),/No usable/);
 assert.throws(()=>prepareGarment(cv,{...fixture(),width:0}),/Invalid/);
 for(let i=0;i<8;i++)assert.ok(prepareGarment(cv,fixture()).profile.upper);
});


test('OpenCV GrabCut removes a simple opaque product background',()=>{
 const input=fixture();delete input.parts;
 for(let i=0;i<input.width*input.height;i++)if(!input.rgba[i*4+3])input.rgba.set([245,245,245,255],i*4);
 const result=prepareGarment(cv,input);
 assert.equal(result.rgba[3],0);
 assert.equal(result.rgba[(70*input.width+50)*4+3],255);
 assert.match(result.warnings.join(' '),/estimated the background/);
});


test('a colored region mask may have an opaque black background without retaining it',()=>{
 const input=fixture();
 for(let i=0;i<input.width*input.height;i++){
  if(!input.rgba[i*4+3])input.rgba.set([245,245,245,255],i*4);
  if(!input.parts[i*4+3])input.parts.set([0,0,0,255],i*4);
 }
 const result=prepareGarment(cv,input);
 assert.equal(result.rgba[3],0);
 assert.equal(result.rgba[(70*input.width+50)*4+3],255);
});

test('transparent leg gaps cannot cancel trouser articulation or push cuffs below the ankles',async()=>{
 const THREE=await import('three');
 const {makeBodyFrame,DEFAULT_FIT}=await import('../src/tryon/schema.ts');
 const {fitMesh}=await import('../src/tryon/meshFit.ts');
 const width=200,height=300,rgba=new Uint8ClampedArray(width*height*4);
 for(let y=20;y<285;y++)for(let x=45;x<155;x++)if(y<85||x<90||x>=110)rgba.set([20,40,200,255],(y*width+x)*4);
 const prepared=prepareGarment(cv,{width,height,rgba,kind:'pants',removeBackground:true});
 const pose=Array.from({length:33},()=>({x:0,y:0,visibility:0}));
 for(const [i,x,y]of[[11,.59,.31],[12,.36,.30],[23,.529,.567],[24,.393,.568],[25,.521,.75],[26,.418,.747],[27,.513,.888],[28,.431,.878]])pose[i]={x,y,visibility:.99};
 const body=makeBodyFrame(pose,288,384,1,100);
 body.anchors.waistLeft={x:.307,y:.523};body.anchors.waistRight={x:.633,y:.534};
 const geometry=new THREE.PlaneGeometry(1,1,40,48),settings={...DEFAULT_FIT,hemTarget:'ankle'};
 const result=fitMesh(prepared.profile,body,geometry.attributes.uv.array,geometry.index.array,prepared.parts,settings);
 assert.equal(result.warpStrength,1);
 const p=prepared.profile,uv=new Float32Array([(p.hem.left.x+p.crotch.x)/2,1-p.hem.left.y,(p.hem.right.x+p.crotch.x)/2,1-p.hem.right.y]);
 const feet=fitMesh(p,body,uv,[],prepared.parts,settings);
 assert.ok(Math.abs(feet.vertices[1]-.878)<1e-5);
 assert.ok(Math.abs(feet.vertices[4]-.888)<1e-5);
 geometry.dispose();
});

test('antialiased sleeve-mask fringes retain the neighboring sleeve label instead of becoming a torso outline',()=>{
 const input=fixture();
 for(let y=20;y<65;y++)for(let x=25;x<35;x++)input.parts.set([255,0,0,255],(y*input.width+x)*4);
 for(let y=20;y<65;y++)input.parts.set([255,0,0,2],(y*input.width+25)*4);
 const out=prepareGarment(cv,input),k=(30*input.width+25)*4;
 assert.deepEqual([...out.parts.slice(k,k+4)],[255,0,0,255]);
});

test('painted collar and shoulder details contribute to upper garment geometry rather than shrinking its shoulder span',()=>{
 const input=fixture();
 for(let y=15;y<30;y++)for(let x=25;x<75;x++)input.parts.set(x<40||x>60?[255,255,0,255]:[0,0,255,255],(y*input.width+x)*4);
 const out=prepareGarment(cv,input);
 assert.ok(out.profile.upper.left.x<=.26);
 assert.ok(out.profile.upper.right.x>=.73);
});
