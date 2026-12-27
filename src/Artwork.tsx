import { useLayoutEffect, useRef } from 'react'

// Adapted from the approved work/dail-start.html. Coordinates are CSS pixels.
function ctxFor(c: HTMLCanvasElement) {
 const w=c.clientWidth,h=c.clientHeight;if(!w||!h)return null
 const d=Math.min(3,Math.max(2,window.devicePixelRatio||1))
 c.width=Math.round(w*d);c.height=Math.round(h*d)
 const g=c.getContext('2d')
 if (!g) return null
 g.scale(d,d)
 return {g,w,h}
}

function drawThumbnail(canvas: HTMLCanvasElement){
 const ctx=ctxFor(canvas)
 if(!ctx)return
 const {g,w,h}=ctx
 const style=getComputedStyle(canvas)
 g.fillStyle=style.getPropertyValue('--lilac').trim()
 g.fillRect(0,0,w,h)
 g.strokeStyle=style.getPropertyValue('--thumb-ink').trim()
 g.lineWidth=.85
 for(let m=0;m<14;m++){
   g.beginPath()
   g.ellipse(w*.5,h*.5,h*(.18+.019*m),h*(.69-.018*m),.2+m*.135,0,Math.PI*2)
   g.stroke()
 }
}

function drawMountains(sky:HTMLCanvasElement,dark:boolean) {
 const ctx=ctxFor(sky)
 if(!ctx)return
 const style=getComputedStyle(sky)
 const token=(name:string)=>style.getPropertyValue(name).trim()
 const apricot=token('--pop'),lilac=token('--lilac')
 const {g,w,h}=ctx;
 let seed=145;
 const rng=()=>{seed=(seed*16807)%2147483647;return seed/2147483647};
 const bg=token('--bg'),line=token('--mesh');
 const small=sky.closest("#dail-solstice")!.clientWidth<521;
 function curve(x:number,z:number,end=false){
  const peak=(p:number,r:number)=>Math.exp(-((x-p)*(x-p))/(r*r));
  if(end)return .62-.26*peak(.85,.13)-.14*peak(.39,.115)+.035*Math.sin(x*17);
  return .69+z*.455-.34*peak(.52-.12*z,.12+.07*z)*(1-z*.25)-.32*peak(.91+.14*z,.155)-.15*peak(.15+z*.16,.10)-.16*peak(.82-.36*z,.16)*Math.sin(z*3.1)+.035*Math.sin(16*x+z*9)+.013*Math.cos(23*x-z*12);
 }
 function dot(x:number,y:number,r:number,color:string | CanvasGradient){g.fillStyle=color;g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill()}
 const cx=w*.699,cy=h*.347,r=Math.min(w*.116,h*.232);
 const halog=g.createRadialGradient(cx,cy,1,cx,cy,r*1.68);
 halog.addColorStop(0,apricot+(dark?'23':'32'));halog.addColorStop(1,apricot+'00');
 g.fillStyle=halog;g.fillRect(0,0,w,h);
 const star=(x:number,y:number,size:number,color:string)=>{
  g.fillStyle=color;g.beginPath();g.moveTo(x-size,y);g.quadraticCurveTo(x,y,x,y-size*1.3);g.quadraticCurveTo(x,y,x+size,y);g.quadraticCurveTo(x,y,x,y+size*1.3);g.quadraticCurveTo(x,y,x-size,y);g.fill();
 };
 for(let i=0;i<(dark?84:36);i++){
  const x=.14+rng()*.86,y=.05+rng()*.56;
  g.globalAlpha=.16+rng()*.62;dot(w*x,y*h,rng()*.78+.23,dark?'#ffeaca':line);
 }
 g.globalAlpha=1;
 g.strokeStyle=dark?'#e7caf65a':'#9173b65c';g.lineWidth=.75;
 g.beginPath();g.ellipse(cx,cy,r*1.19,r*1.19,0,0,Math.PI*2);g.stroke();
 g.beginPath();g.ellipse(cx-w*.039,cy+h*.055,r*2.85,r*.7,-.31,0,Math.PI*2);g.stroke();
 const disc=g.createLinearGradient(cx,cy-r,cx,cy+r);
 disc.addColorStop(0,dark?'#ffdda5':apricot);disc.addColorStop(1,dark?apricot:'#ffc785');
 dot(cx,cy,r,disc);
 g.save();g.beginPath();g.arc(cx,cy,r,0,Math.PI*2);g.clip();
 for(let i=0;i<r*r*1.4;i++){
  g.fillStyle=rng()>.5?'#fff5ce60':'#6626111d';g.fillRect(cx+(rng()*2-1)*r,cy+(rng()*2-1)*r,.75,.75)
 }
 g.restore();
 if(dark){
  g.save();g.beginPath();g.arc(cx,cy,r+.35,0,Math.PI*2);g.clip();
  dot(cx-r*.38,cy-r*.22,r*.91,bg);g.restore();
 }
 star(.29*w,.31*h,4,line);star(.49*w,.158*h,5,dark?'#ffe4be':line);star(w*.892,h*.23,6,apricot);star(.802*w,.09*h,2.4,line);
 function path(z:number,end=false){
  g.beginPath();for(let x=0;x<=w+2;x+=2)g.lineTo(x,curve(x/w,z,end)*h);
 }
 path(0,true);g.lineTo(w,h);g.lineTo(0,h);g.closePath();g.fillStyle=dark?'#49335a':'#dbc6fb';g.fill();
 for(let j=0;j<w*1.85;j++){
  const x=rng(),y=curve(x,0,true);g.fillStyle=dark?'#c198fe75':'#8761bf80';g.fillRect(w*x,h*(y+rng()*.16),.95,.95)
 }
 const top=g.createLinearGradient(0,.27*h,0,h);top.addColorStop(0,dark?'#44305f':'#ebdeff');top.addColorStop(.58,dark?'#302342':'#d0b3f7');top.addColorStop(1,dark?'#2a1e2d':'#ac84e1');
 path(0);g.lineTo(w,h);g.lineTo(0,h);g.closePath();g.fillStyle=top;g.fill();
 for(let j=0;j<52;j++){
  const z=j/51;
  path(z);g.lineWidth=j===0?1.15:.73;g.strokeStyle=dark?lilac+'c8':'#693dada8';g.stroke();
 }
 for(let x=0;x<w+10;x+=8.7){
  g.beginPath();
  for(let j=0;j<62;j++){
   const z=j/61;const a=x/w+(x/w-.57)*z*.53-.049*z;g.lineTo(a*w,curve(a,z)*h);
  }
  g.lineWidth=.48;g.strokeStyle=dark?'#cdadff80':'#643f9f80';g.stroke()
 }
 const range=g.createLinearGradient(0,h*.66,0,h);
 range.addColorStop(0,dark?'#8060a5':'#b495fc');range.addColorStop(1,dark?'#36204a':'#784bbb');
 g.beginPath();
 const front=(x:number)=>.855+.081*Math.sin((x-.48)*9)+.053*Math.cos(x*13)-.18*Math.exp(-Math.pow((x-.986)/.17,2));
 for(let x=0;x<=w+1;x++)g.lineTo(x,h*front(x/w));
 g.lineTo(w,h);g.lineTo(0,h);g.closePath();g.fillStyle=range;g.fill();
 for(let i=0;i<29;i++){
  g.beginPath();for(let x=0;x<=w+2;x+=2)g.lineTo(x,h*(front(x/w+.003*i)+i*.012));
  g.strokeStyle=dark?'#e7d0ff8c':'#48217d88';g.lineWidth=.8;g.stroke();
 }
 for(let i=0;i<4;i++){
  const x=[.208,.514,.764,.924][i]!,y=curve(x,0);
  const dy=h*[.12,.1,.16,.085][i]!;g.beginPath();g.setLineDash([2,3]);g.moveTo(x*w,y*h+2);g.lineTo(x*w,y*h-dy);g.lineWidth=.85;g.strokeStyle=line;g.stroke();g.setLineDash([]);
  dot(x*w,y*h,2.3,dark?'#ebd3ff':'#7641b4');dot(x*w,y*h-dy,3.8,bg);dot(x*w,y*h-dy,2.6,i%2?apricot:line);
 }
 g.globalCompositeOperation='destination-in';
 const fade=g.createLinearGradient(0,0,w,0);fade.addColorStop(0,'#0000');fade.addColorStop(small ? .25 : .12,'#0001');fade.addColorStop(small ? .49 : .38,'#000');g.fillStyle=fade;g.fillRect(0,0,w,h);
 const bottom=g.createLinearGradient(0,h-40,0,h);bottom.addColorStop(0,'#000');bottom.addColorStop(1,'#0000');g.fillStyle=bottom;g.fillRect(0,0,w,h);
 g.globalCompositeOperation='source-over';
}

export function Artwork({kind, dark}:{kind:'mountains'|'thumb';dark:boolean}) {
 const ref=useRef<HTMLCanvasElement>(null)
 useLayoutEffect(()=>{
   const canvas=ref.current!
   const paint=()=>kind==='thumb'?drawThumbnail(canvas):drawMountains(canvas,dark)
   const observer=new ResizeObserver(paint)
   observer.observe(canvas)
   return ()=>observer.disconnect()
 },[dark,kind])
 return <canvas className={kind} aria-hidden="true" ref={ref} />
}
