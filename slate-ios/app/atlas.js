// Offline geometry only. Tile coordinates stay inside the app.
const SlateAtlas=(()=>{
  const blocks=new Map(),tiles=new Map(),K=Math.PI/180;
  const reefOrder=[10,30,5,60,15,100,20,40];
  let depths,reefs,frame,layer,last,tint,soft;
  function repaint(){
    if(!frame)frame=requestAnimationFrame(()=>{frame=0;if(document.getElementById('mapgl'))mapPaint()})
  }
  function read(file,parse){
    const entry={};
    fetch('atlas/'+file+'.bin').then(r=>{
      if(!r.ok)throw Error('Missing atlas data');
      return r.arrayBuffer()
    }).then(buf=>{entry.data=parse(buf);repaint()}).catch(()=>{entry.failed=true});
    return entry
  }
  function remember(cache,key,value,max){
    cache.delete(key);cache.set(key,value);
    if(cache.size>max)cache.delete(cache.keys().next().value);
    return value
  }
  function block(buf){
    const view=new DataView(buf),index=new Map();
    if(buf.byteLength===1)return index;
    for(let i=0;i<buf.byteLength;){
      const id=view.getUint8(i),size=view.getUint32(i+1,true);
      index.set(id,new Uint8Array(buf,i+5,size));i+=5+size
    }
    return index
  }
  function decode(bytes,x,y,ring=coastRing){
    let pos=0;
    const uint=()=>{
      let value=0;
      for(let shift=0;shift<32&&pos<bytes.length;shift+=7){
        const b=bytes[pos++];value|=(b&127)<<shift;if(b<128)return value
      }
      throw Error('Invalid shoreline')
    };
    const delta=n=>(n>>>1)^-(n&1),rings=[];
    while(pos<bytes.length){
      const n=uint(),a=new Float64Array(n*3);
      let u=0,v=0;
      for(let i=0;i<n;i++){
        u+=delta(uint());v+=delta(uint());
        const lon=K*(x+u/50000),lat=K*(y+v/50000),cp=Math.cos(lat);
        a[i*3]=cp*Math.cos(lon);a[i*3+1]=cp*Math.sin(lon);a[i*3+2]=Math.sin(lat)
      }
      rings.push(ring(a))
    }
    return rings
  }
  function coast(v){
    if(v.s>.045)return null;
    const lat=v.p0/K,lon=v.l0/K,r=(Math.hypot(v.pw,v.ph)/2+60)/v.R/K*1.01;
    const dx=r/Math.cos((Math.abs(lat)+r)*K),parts=[];
    // For very large windows use the existing intermediate scale.
    if(dx>10||dx<0||r>3)return null;
    let ready=true;
    for(let y=Math.floor(lat-r);y<=Math.floor(lat+r);y++)for(let i=Math.floor(lon-dx);i<=Math.floor(lon+dx);i++){
      const x=(i+540)%360-180,key=x+','+y;
      let rings=tiles.get(key);
      if(!rings){
        const w=Math.floor(x/10)*10,s=Math.floor(y/10)*10,id='c'+w+'_'+s;
        const entry=remember(blocks,id,blocks.get(id)||read(id,block),10);
        if(!entry.data){ready=false;continue}
        const bytes=entry.data.get((y-s)*10+x-w);
        rings=bytes?decode(bytes,x,y):[]
      }
      parts.push(remember(tiles,key,rings,60))
    }
    return ready?parts:null
  }

  function unpack(buf){
    const bytes=new Uint8Array(buf),end=bytes.indexOf(10);
    const rows=JSON.parse(new TextDecoder().decode(bytes.subarray(0,end)));
    return rows.map(([at,len,kind,w,s,e,n,unit])=>({
      data:new DataView(buf,end+1+at,len),kind,w,s,e,n,unit
    }))
  }
  // Keep the survey scale distinct from the two ETOPO overview scales.
  // Feather the satellite tint independently of the contour lines.
  // Two small canvases keep the blur off the full-resolution phone surface
  // and work on WebKit versions without canvas filters.
  function reefTint(c,v,bands,color,alpha,cell){
    const step=Math.max(2,Math.min(16,cell*1.05));
    const w=Math.ceil(v.pw/step)+4,h=Math.ceil(v.ph/step)+4;
    tint??=document.createElement('canvas');
    soft??=document.createElement('canvas');
    for(const canvas of [tint,soft]){
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    }
    const t=tint.getContext('2d'),s=soft.getContext('2d');
    t.clearRect(0,0,w,h);s.clearRect(0,0,w,h);
    t.save();t.translate(2,2);t.scale(1/step,1/step);
    t.fillStyle=color;t.globalCompositeOperation='lighter';
    for(const [level,{fill}] of bands){
      if(level>15)continue; // Navy contours are lines only
      t.globalAlpha=.02+level*.012;t.fill(fill)
    }
    t.restore();
    s.save();s.globalCompositeOperation='lighter';
    for(let x=-1;x<=1;x++)for(let y=-1;y<=1;y++){
      s.globalAlpha=(x?1:2)*(y?1:2)/16;s.drawImage(tint,x,y)
    }
    s.restore();
    c.globalAlpha=alpha;c.imageSmoothingEnabled=true;
    c.drawImage(soft,-2*step,-2*step,w*step,h*step)
  }
  // A regional grid fades out before its cells would look like individual reefs.
  function contours(v){
    if(v.s>.28){last=null;return null}
    const lat=v.p0/K,lon=v.l0/K,r=(Math.hypot(v.pw,v.ph)/2+60)/v.R/K*1.03;
    const reefView=v.s<=.005&&lat+r>11.85&&lat-r<12.52&&lon+r*1.1>-69.23&&lon-r*1.1<-68.06;
    const source=reefView?(reefs??=read('reefs',unpack)):(depths??=read('depths',unpack));
    if(!source.data)return null;
    const key=[v.p0,v.l0,v.s,v.pw,v.ph,devicePixelRatio,MAPV.cols[4]].join('/');
    if(last?.key===key)return last;
    last=null;
    const dx=Math.abs(lat)+r>=90?180:r/Math.cos((Math.abs(lat)+r)*K);
    const visible=source.data.filter(t=>t.s<=lat+r&&t.n>=lat-r&&
      Math.abs(((t.e+t.w)/2-lon+540)%360-180)<=dx+(t.e-t.w)/2);
    const kind=reefView?3:visible.some(t=>t.kind===2)&&v.s<=.009?2:
      visible.some(t=>t.kind===1&&lon>=t.w&&lon<=t.e&&lat>=t.s&&lat<=t.n)&&v.s<=.045?1:0;
    const alpha=reefView?Math.min(1,(.005-v.s)/.002,v.s/.00022):
      Math.min(1,(.28-v.s)/.09,kind===2?v.s/.00022:kind===1?(v.s-.005)/.005:(v.s-.022)/.022);
    if(alpha<=0)return null;
    const cell=v.R*10/6371000; // screen pixels per 10 m reef sample
    const bands=new Map(),labels=[],edges=[];
    const north=lat+r,south=lat-r,west=lon-dx,east=lon+dx;
    // Fade the outer perimeter only. Adjacent surveyed tiles share a continuous fill.
    if(kind&&!reefView){
      const grid=visible.filter(t=>t.kind===kind);
      for(const {w,s,e,n} of grid){
        const nw=mapXY(w,n,v),se=mapXY(e,s,v);
        const left=nw[0],right=se[0],top=nw[1],bottom=se[1];
        const fade=Math.min(72,(right-left)/4,(bottom-top)/4);
        if(!grid.some(t=>t.e===w&&t.s===s))edges.push([left,top,left+fade,bottom,1,0]);
        if(!grid.some(t=>t.w===e&&t.s===s))edges.push([right,top,right-fade,bottom,1,0]);
        if(!grid.some(t=>t.n===s&&t.w===w))edges.push([left,bottom,right,bottom-fade,0,1]);
        if(!grid.some(t=>t.s===n&&t.w===w))edges.push([left,top,right,top+fade,0,1])
      }
    }
    for(const tile of visible){
      const {data,kind:k,w,s,e,n,unit}=tile;
      if(k!==kind)continue;
      // Skip whole runs that lie on one side of the viewport, keeping both
      // endpoints so that the winding of polygons around the view is unchanged.
      const chunks=tile.chunks??=new Map();
      const get=i=>data.getUint32(i,true);
      for(let i=0;i<data.byteLength;){
        // Reef bands end at the coverage mask. Stroke only the separate
        // open isolines, never the edge of missing satellite observations.
        const tag=get(i),level=tag&0x7fffffff,onlyLine=tag>>>31,end=i+8+get(i+4);i+=8;
        if(!bands.has(level))bands.set(level,{fill:new Path2D(),line:new Path2D()});
        const {fill,line}=bands.get(level);
        while(i<end){
          const count=get(i);i+=4;
          let a,b,edge;
          for(let j=0;j<count;j++,i+=4){
            if(kind&&j%32===1&&j+32<count){
              let box=chunks.get(i);
              if(!box){
                let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
                for(let a=i-4;a<=i+124;a+=4){
                  const x=w+data.getUint16(a,true)*unit,y=s+data.getUint16(a+2,true)*unit;
                  x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y)
                }
                box={x0,y0,x1,y1};chunks.set(i,box)
              }
              if(box.x0>east||box.x1<west||box.y0>north||box.y1<south){j+=31;i+=124}
            }
            const u=data.getUint16(i,true),t=data.getUint16(i+2,true);
            const x=w+u*unit,y=s+t*unit,[px,py]=mapXY(x,y,v);
            const border=(u===0?1:0)|(t===0?2:0)|(e-x<unit/2?4:0)|(n-y<unit/2?8:0);
            if(!onlyLine){
              if(!j)fill.moveTo(px,py);else fill.lineTo(px,py);
              if(reefView)continue
            }
            // Tile boundaries close the fill but are never depth contours.
            if(!j||(edge&border))line.moveTo(px,py);
            else {
              // Round within half a source cell. Preserve line ends, including
              // shared tile crossings, and keep labels on the rounded path.
              let lx=px,ly=py;
              if(onlyLine){
                const f=Math.min(.5,cell*.5/Math.hypot(px-a,py-b));
                const dx=(px-a)*f,dy=(py-b)*f;
                line.quadraticCurveTo(a,b,a+dx,b+dy);
                line.lineTo(px-dx,py-dy);
                if(j===count-1)line.lineTo(px,py);
                lx=(px+a)/2;ly=(py+b)/2
              }else line.lineTo(px,py);
              if(lx>35&&ly>65&&lx<v.pw-55&&ly<v.ph-130&&Math.hypot(px-a,py-b)>2){
                labels.push({x:lx,y:ly,level})
              }
            }
            a=px;b=py;edge=border
          }
          if(!onlyLine)fill.closePath()
        }
      }
    }
    if(!bands.size)return null;
    // Alternate sources so a steep drop-off can have a deep label even
    // when the three shallow contours would otherwise take all the slots.
    if(reefView)labels.sort((a,b)=>reefOrder.indexOf(a.level)-reefOrder.indexOf(b.level));
    return last={key,kind,labels,alpha,paint(c,color){
      if(!this.ready){
        layer??=document.createElement('canvas');
        if(layer.width!==c.canvas.width||layer.height!==c.canvas.height){
          layer.width=c.canvas.width;layer.height=c.canvas.height
        }
        const ctx=layer.getContext('2d');
        ctx.setTransform(c.getTransform());
        ctx.clearRect(0,0,v.pw,v.ph);
        this.draw(ctx,color);this.ready=true
      }
      c.drawImage(layer,0,0,v.pw,v.ph)
    },draw(c,color){
      c.save();c.fillStyle=c.strokeStyle=color;c.lineWidth=.85;c.lineJoin='round';
      if(reefView){
        reefTint(c,v,bands,color,alpha,cell);
        c.lineCap='round'
      }
      for(const [level,{fill,line}] of bands){
        if(!reefView){c.globalAlpha=alpha*(kind===2 ? .043 : .035);c.fill(fill)}
        c.globalAlpha=alpha*(reefView ? (level>15 ? .38 : .54) : kind===2 ? .36 : .26);c.stroke(line)
      }
      c.globalAlpha=1;c.globalCompositeOperation='destination-out';
      for(const [x,y,X,Y,horiz,vert] of edges){
        const grad=c.createLinearGradient(x,y,horiz?X:x,vert?Y:y);
        grad.addColorStop(0,'#000');grad.addColorStop(1,'transparent');
        c.fillStyle=grad;
        const padX=horiz?Math.sign(X-x)*3:0,padY=vert?Math.sign(Y-y)*3:0;
        c.fillRect(x-padX,y-padY,X-x+padX,Y-y+padY)
      }
      c.restore()
    },edges}
  }
  function label(c,v,boxes,hit){
    const d=v.depths;
    if(!d||d.alpha<.65)return;
    c.save();c.font='500 10px -apple-system,system-ui';c.textAlign='center';c.textBaseline='middle';
    c.lineJoin='round';c.lineWidth=3;c.strokeStyle=MAPV.cols[0];
    c.fillStyle=getComputedStyle(c.canvas).getPropertyValue('--ink2').trim();
    const used=new Set();
    for(const {x,y,level} of d.labels){
      if(d.edges.some(([a,b,u,t])=>x>=Math.min(a,u)&&x<=Math.max(a,u)&&y>=Math.min(b,t)&&y<=Math.max(b,t)))continue;
      if(used.has(level)||boxes.some(b=>hit([x-32,y-10,x+32,y+10],b)))continue;
      const text=fD(level,0);
      c.strokeText(text,x,y);c.fillText(text,x,y);
      boxes.push([x-70,y-45,x+70,y+45]);used.add(level);
      if(used.size>=Math.max(3,Math.floor(v.pw/95)))break
    }
    c.restore()
  }
  if(typeof module!=="undefined")module.exports={block,decode};
  return {coast,contours,label}
})();
