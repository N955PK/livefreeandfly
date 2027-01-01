// Route names are scoped to one resort. Never choose a status by proximity or a
// partial word match. Keep ambiguous names gray, even if only one lift is open.
function matchLiftRoutes(key, routes, names) {
  const clean = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase()
    .replace(/['’]/g,"").replace(/[^a-z0-9]+/g," ").trim();
  const short = s => clean(s.replace(/(?:^#\d+\s+|\s+#\d+$|\s+\(\d+\)$)/g,"")
    .replace(/^Chair (\d+) · .+$/i,"Chair $1").replace(/^Chair \d+ - /i,"")
    .replace(/^[A-Z0-9] -? |^\d+-/i,"").replace(/\s+\([^)]*\)$/,""))
    .replace(/^(.*express) \d+$/,"$1").replace(/^the /,"").replace(/\b(fixed grip|high speed|express|chairlift|chair|lift|quad|triple|double|six pack|detachable)\b/g,"").replace(/ /g,"");
  const aliases = {
    palisades: {"Gold Coast Funitel":"Funitel", "Base to Base Gondola":"Base to Base Gondola to Alpine"},
    alpine: {"Summit Six":"Summit Express", "Base to Base Gondola":"Base to Base Gondola to Palisades"},
    mammoth: {"High Five Express":"High 5 Express", "Panorama Gondola Upper":"Panorama Upper", "Panorama Gondola Lower":"Panorama Lower"},
    magic: {"Red Chair":"Red Summit Chair", "Black Line Quad":"Black Summit Quad", "Green Chair":"Green Mid-Mtn Chair"},
    hudsonbay: {"Panorama":"Panorama T-Bar", "Prairie":"Prairie T-Bar"},
    elkmountain: {"Lift A Beginner's Chair":"Beginners Chair (Double) A", "Lift B East Chair":"East Chair (Double) B",
      "Lift C East Chair":"East Chair (Double) C","Lift D Middle Chair":"Middle Chair (Double) D",
      "Lift E North Chair":"North Chair (Double) E","Lift F North Chair":"North Chair (Quad) F"},
    arcticvalley: {"Chair One":"Chair 1","Chair Two":"Chair 2"},
    heavenly: {"Mott Canyon":"Mott", "Aerial Tramway":"The Tram", "Heavenly Gondola":"Gondola"}
  };
  const routeNames = routes.map(([name,ref]) => name.split(", ")[0] || (ref ? "Chair "+ref : ""));
  const index = (array, normalize) => {
    const result = new Map();
    array.forEach((name,i) => {
      const k = normalize(name);
      if (k) result.set(k,result.has(k) ? -1 : i);
    });
    return result;
  };
  const literal = index(routeNames,clean), exact = index(names,clean), reduced = index(names,short), unique = index(routeNames,short);
  return routeNames.map((name,i) => {
    const k = short(name), alias = aliases[key]?.[name];
    if (literal.get(clean(name)) !== i) return -1;
    if (exact.has(clean(name))) return exact.get(clean(name));
    if (alias && exact.has(clean(alias))) return exact.get(clean(alias));
    return unique.get(k) === i ? reduced.get(k) ?? -1 : -1;
  });
}

// Use the greatest vertical rise from the lowest terminal to the highest.
// Weighted clusters avoid pointing at an isolated beginner tow on another face.
function uphillAngle(lines,at) {
  const ends=lines.flatMap(({points:p})=>[[p[0],p[1]],p.slice(-2)])
    .map(([x,y])=>({x,y,z:at(x,y)})).sort((a,b)=>a.z-b.z);
  const base=ends[0], summit=ends.at(-1), rise=summit.z-base.z;
  if(rise<1)return 0;
  function center(end) {
    const sum={x:0,y:0,w:0};
    for(const p of ends) {
      const w=Math.max(0,1-Math.abs(end.z-p.z)/(.18*rise))**2;
      sum.x+=p.x*w;sum.y+=p.y*w;sum.w+=w;
    }
    return [sum.x/sum.w,sum.y/sum.w];
  }
  const [bx,by]=center(base), [sx,sy]=center(summit);
  return Math.atan2(bx-sx,by-sy);
}

if (typeof module !== "undefined") {
  module.exports = matchLiftRoutes;
  module.exports.uphillAngle = uphillAngle;
}

if (typeof customElements !== "undefined") {
  let routes;
  let elevations;
  async function liftTerrain(key) {
    elevations ||= fetch("data/lift-terrain.bin").then(async r=>{
      if(!r.ok) throw Error("Elevation layer unavailable");
      const bytes=new Uint8Array(await r.arrayBuffer()), end=bytes.indexOf(10);
      const [size,index]=JSON.parse(new TextDecoder().decode(bytes.subarray(0,end)));
      return {size,index,grid:bytes.subarray(end+1)};
    }).catch(()=>{elevations=null;return null});
    const data=await elevations;
    if(!data?.index[key]) return null;
    const {size,index,grid}=data, [start,x,y,r,low,high]=index[key];
    if(start+size*size>grid.length || high<=low) return null;
    // Local coordinates in meters, with positive y pointing south.
    const step=(size-1)/(2*r);
    function at(east,south) {
      const u=Math.max(0,Math.min(size-1.001,(east-x+r)*step));
      const v=Math.max(0,Math.min(size-1.001,(south-y+r)*step));
      const i=start+Math.floor(v)*size+Math.floor(u), a=u%1,b=v%1;
      return low+(high-low)*((grid[i]*(1-a)+grid[i+1]*a)*(1-b)+(grid[i+size]*(1-a)+grid[i+size+1]*a)*b)/255;
    }
    return {x,y,r,low,high,at};
  }

  // Orthographic relief. Rasterize each slice from back to front so nearer
  // ridges hide distant slopes. No second WebGL context alongside the region map.
  function renderRelief(model,view,dark,resolution) {
    const {r,x,y,at,low,high}=model;
    const {factor,ox,oy,c,s,w,h,tilt,vertical,relief}=view;
    const layer=document.createElement("canvas");
    layer.width=Math.round(w*resolution);layer.height=Math.round(h*resolution);
    const ctx=layer.getContext("2d"),img=ctx.createImageData(layer.width,layer.height);
    const pixels=img.data, range=high-low, unit=1/(factor*resolution);
    const spacing=r/62, stride=Math.max(r/190,unit*.72);
    // Lit snow, blue shadow, and layers of rock cut along the rim.
    const shade=dark?[22,53,89]:[66,111,158], sun=dark?[180,220,249]:[255,255,255];
    for(let col=0;col<layer.width;col++) {
      const u=(col+.5)*unit-ox/factor;
      if(Math.abs(u)>=r)continue;
      const edge=Math.sqrt(r*r-u*u);
      const n=Math.ceil(2*edge/stride);
      let previous;
      for(let j=0;j<=n;j++) {
        const v=edge*(2*j/n-1), east=x+c*u+s*v, south=y-s*u+c*v;
        const z=at(east,south), level=(z-low)/range;
        const py=Math.round((oy+(v*tilt-(z-low)*vertical)*factor)*resolution);
        const bottom=j===n && vertical ? Math.round((oy+(edge*tilt+r*.09)*factor)*resolution) : py;
        if(j>0 && py>previous && py>0 && previous<layer.height) {
          const du=(at(east+c*spacing,south-s*spacing)-z)*relief/spacing;
          const dv=(at(east+s*spacing,south+c*spacing)-z)*relief/spacing;
          const light=(.58*du+.48*dv+.62)/Math.hypot(du,dv,1);
          const tone=Math.max(0,Math.min(1,.05+.58*light+.56*level));
          const red=shade[0]+(sun[0]-shade[0])*tone,green=shade[1]+(sun[1]-shade[1])*tone,blue=shade[2]+(sun[2]-shade[2])*tone;
          for(let row=Math.max(0,previous);row<Math.min(py,layer.height);row++) {
            const k=4*(row*layer.width+col);
            pixels[k]=red;pixels[k+1]=green;pixels[k+2]=blue;pixels[k+3]=255;
          }
        }
        if(j===n) {
          const depth=Math.max(1,bottom-py);
          for(let row=Math.max(0,py);row<Math.min(bottom,layer.height);row++) {
            const t=(row-py)/depth, k=4*(row*layer.width+col);
            const band=(dark?20:50)+28*(1-t)-16*u/r+(t<.08?32:0)+(t>.78?10:0);
            pixels[k]=band*.58;pixels[k+1]=band+19;pixels[k+2]=band+56;pixels[k+3]=255;
          }
        }
        previous=py;
      }
    }
    ctx.putImageData(img,0,0);
    return layer;
  }

  // Offer each label several positions around its line. Keep the controls,
  // other names and the lift terminals clear, placing the selected lift first.
  function drawLabels(ctx,lines,selected,w,h,zoom,dark) {
    ctx.save();
    const used=[[0,0,54,57],[w-55,0,55,137],[0,h-33,98,33],[w-122,h-33,122,33]];
    const intersects=([x,y,a,b])=>used.some(([u,v,c,d])=>x<u+c+4&&x+a+4>u&&y<v+d+3&&y+b+3>v);
    const score=l=>l===selected?Infinity:l.length*(l.row?1.6:1);
    for(const line of lines) {
      for(const [x,y] of [line.path[0],line.path.at(-1)])used.push([x-3,y-3,6,6]);
    }
    const labels=[];
    for(const l of [...lines].sort((a,b)=>score(b)-score(a))) {
      if(l.name==="Unnamed lift" || labels.length>=Math.ceil(w/51)*zoom)continue;
      ctx.font=(l===selected?"700 12":"600 11")+"px system-ui";
      const name=l.name.split(", ")[0],width=ctx.measureText(name).width+12;
      const anchors=[l.path[Math.floor(l.path.length/2)],l.path.at(-1),l.path[0]];
      let best;
      for(const [x,y] of anchors) {
        if(x<0||x>w||y<0||y>h)continue;
        const side=x<w/2?-1:1;
        for(const offset of [16,32,50,72])for(const dir of [side,-side,0])for(const sign of [-1,1]) {
          const left=x+(dir===0?-width/2:dir===1?10:-width-10);
          const top=y+sign*offset-9;
          if(left<5||left+width>w-5||top<5||top+18>h-5||intersects([left,top,width,18]))continue;
          const hits=lines.reduce((count,line)=>count+Number(line.path.some(([a,b])=>a>left&&a<left+width&&b>top&&b<top+18)),0);
          const cost=hits*42+offset+(dir===side?0:6);
          if(!best || cost<best.cost)best={x,y,left,top,width,name,cost};
          if(cost===16)break;
        }
        if(best?.cost<=32)break;
      }
      if(!best || (best.cost>75&&l!==selected))continue;
      used.push([best.left,best.top,width,18]);
      labels.push({...best,line:l});
    }
    ctx.textBaseline="middle";
    for(const label of labels) {
      const {x,y,left,top,width,name,line}=label, active=selected===line;
      ctx.globalAlpha=selected&&!active ? .34 : 1;
      ctx.strokeStyle=dark?"#b2d4eb":"#405c78";ctx.lineWidth=1;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(Math.max(left+6,Math.min(left+width-6,x)),top+9);ctx.stroke();
      ctx.fillStyle=active?"#1269ca":dark?"#0f253ee8":"#fffffff2";
      ctx.beginPath();ctx.roundRect(left,top,width,18,6);ctx.fill();
      ctx.font=(active?"700 12":"600 11")+"px system-ui";
      ctx.fillStyle=active||dark?"white":"#12375c";ctx.fillText(name,left+6,top+9);
    }
    ctx.restore();
    return labels;
  }

  customElements.define("lift-map",class extends HTMLElement {
    connectedCallback() {
      this.resize = new ResizeObserver(() => {
        if (!this.clientWidth) return;
        if (this.draw) this.draw();
        else if (!this.loading) this.load();
      });
      this.resize.observe(this);
    }
    disconnectedCallback() {
      this.resize.disconnect();
      cancelAnimationFrame(this.frame);
      this.theme?.disconnect();
    }
    async load() {
      this.loading=true;
      const resort=mountain(this.dataset.key);
      if (!resort) return;
      const height=liftTerrain(resort.key);
      routes ||= fetch("data/lifts.json").then(r=>r.json()).catch(()=>{routes=null;return {};});
      const paths=(await routes)[resort.key], terrain=await height;
      if (!this.isConnected || !paths?.length) {this.hidden=true;return;}
      const rows=[...this.parentElement.querySelectorAll("[data-lift]")];
      const matches=matchLiftRoutes(resort.key,paths,rows.map(r=>r.firstElementChild.textContent));
      const lines=paths.map(([name,ref,points],i)=>{
        const row=rows[matches[i]];
        return {points,row,kind:row?.dataset.lift || "unknown",
          name:row?.firstElementChild.textContent || name || (ref ? "Lift "+ref : "Unnamed lift")};
      });
      this.innerHTML=`<div class="lm-frame"><canvas aria-label="Lift routes"></canvas>
        <button type="button" class="lm-north" aria-label="Reset lift map" title="Reset view">N</button>
        <button type="button" class="lm-mode" title="Switch map view">2D</button>
        <div class="lm-tools"><button aria-label="Zoom in" type="button">+</button><button aria-label="Zoom out" type="button">−</button></div>
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>
        <span class="lm-scale"></span></div>
        <div class="lm-key">${Object.entries({open:"Open",hold:"Hold",soon:"Scheduled",closed:"Closed",unknown:"No status"}).filter(([k])=>lines.some(l=>l.kind===k)).map(([k,v])=>`<span><i class="s-${k}"></i>${v}</span>`).join("")}</div>
        <button class="lm-info" type="button" aria-live="polite" hidden></button>`;
      const canvas=this.querySelector("canvas"), ctx=canvas.getContext("2d"), scale=this.querySelector(".lm-scale");
      const info=this.querySelector(".lm-info"), legend=this.querySelector(".lm-key");
      const [plus,minus]=this.querySelectorAll(".lm-tools button");
      const bounds=axis=>lines.flatMap(l=>l.points.filter((_,i)=>i%2===axis));
      const xs=bounds(0), ys=bounds(1);
      const midX=(Math.min(...xs)+Math.max(...xs))/2, midY=(Math.min(...ys)+Math.max(...ys))/2;
      const dx=Math.max(...xs)-Math.min(...xs), dy=Math.max(...ys)-Math.min(...ys);
      const model=terrain || {x:midX,y:midY,r:Math.hypot(dx,dy)*.58,at:()=>0,low:0,high:1};
      const {x,y,r,at,low,high}=model;
      const compass=this.querySelector(".lm-north"), mode=this.querySelector(".lm-mode");
      mode.hidden=!terrain;
      const home=uphillAngle(lines,at);
      let selected, zoom=1, angle=home, panX=0, panY=0, background, labels=[], down;
      let flat=!terrain;
      // Sample along each cable, including long straight segments with no intermediate towers.
      for(const line of lines) {
        const p=line.points;
        line.samples=[[p[0],p[1],at(p[0],p[1])-low]];
        line.length=0;
        for(let i=2;i<p.length;i+=2) {
          const a=p[i-2], b=p[i-1], dx=p[i]-a, dy=p[i+1]-b;
          const length=Math.hypot(dx,dy), steps=Math.max(1,Math.ceil(length*40/r));
          line.length+=length;
          for(let j=1;j<=steps;j++){
            const east=a+dx*j/steps, south=b+dy*j/steps;
            line.samples.push([east,south,at(east,south)-low]);
          }
        }
      }
      const colors=()=>Object.fromEntries([...legend.querySelectorAll("i")].map(el=>[el.className.slice(2),getComputedStyle(el).backgroundColor]));
      this.draw=()=>{
        const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio,3);
        if (!w || !h) return;
        const dark=document.documentElement.classList.contains("dark");
        const c=Math.cos(angle), s=Math.sin(angle), tilt=flat?1:.54;
        const relief=Math.min(5,.58*r/(high-low)), vertical=flat?0:relief;
        const factor=zoom*Math.min((w-20)/(2*r),(h-24)/((flat?2:1.72)*r));
        const limit=r*factor*(1-1/zoom);
        panX=Math.max(-limit,Math.min(limit,panX));
        panY=Math.max(-limit,Math.min(limit,panY));
        const ox=w/2+panX, oy=h/2+panY+(flat?0:((high-low)*vertical-.09*r)*factor/2);
        compass.style.setProperty("--bearing",angle+"rad");
        for(const line of lines) {
          line.path=line.samples.map(([a,b,z])=>[
            ox+(c*(a-x)-s*(b-y))*factor,
            oy+((s*(a-x)+c*(b-y))*tilt-z*vertical)*factor
          ]);
        }
        if (canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)) {
          canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);background=null;
        }
        ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
        if(terrain) {
          if(!flat){
            ctx.save();ctx.shadowColor="#12356350";ctx.shadowBlur=14*dpr;ctx.shadowOffsetY=6*dpr;
            ctx.fillStyle=dark?"#152a42":"#49658c";
            ctx.beginPath();ctx.ellipse(ox,oy+.09*r*factor,r*factor,tilt*r*factor,0,0,Math.PI*2);
            ctx.fill();ctx.restore();
          }
          const resolution=down?.moved ? .65 : Math.min(dpr,2);
          background ||= renderRelief(model,{factor,ox,oy,c,s,w,h,tilt,vertical,relief},dark,resolution);
          ctx.drawImage(background,0,0,w,h);
        }
        const palette=colors(), halo=dark?"#101921":"#fff";
        ctx.lineCap="round";ctx.lineJoin="round";
        function paint(line) {
          const active=line===selected, pts=line.path;
          ctx.globalAlpha=selected && !active ? .36 : 1;
          ctx.beginPath();
          for(const point of pts)ctx.lineTo(...point);
          ctx.strokeStyle=halo;ctx.lineWidth=active?8:4.8;ctx.stroke();
          ctx.strokeStyle=palette[line.kind];ctx.lineWidth=active?4.5:2.6;
          if(line.kind==="unknown") ctx.setLineDash([3,5]);
          ctx.stroke();ctx.setLineDash([]);
          for(const i of [0,pts.length-1]){
            ctx.beginPath();ctx.arc(...pts[i],active?4:2.6,0,Math.PI*2);
            ctx.fillStyle=halo;ctx.fill();ctx.lineWidth=active?2.6:1.7;ctx.stroke();
          }
        }
        lines.forEach(l=>{if(l!==selected)paint(l)});
        if(selected)paint(selected);
        ctx.globalAlpha=1;
        labels=down?.moved ? [] : drawLabels(ctx,lines,selected,w,h,zoom,dark);
        const meters=[5000,2000,1000,500,200,100,50,20,10,5,2,1].find(n=>n*factor<=74)||1;
        scale.style.width=meters*factor+"px";scale.textContent=meters>=1000?meters/1000+" km":meters+" m";
        plus.disabled=zoom>=4;minus.disabled=zoom<=1;
      };
      const refresh=()=>{background=null;this.draw()};
      const select=line=>{
        selected=selected===line?null:line;
        legend.hidden=!!selected;info.hidden=!selected;
        for(const l of lines) if(l.row) l.row.setAttribute("aria-pressed",String(l===selected));
        if(selected) {
          const label=document.createElement("b"),status=document.createElement("span");
          label.textContent=selected.name;
          status.textContent=selected.row?.lastElementChild.textContent || "No status";
          info.replaceChildren(label,status,"×");
        }
        this.draw();
      };
      for(const line of lines) if(line.row) {
        line.row.setAttribute("role","button");line.row.tabIndex=0;
        line.row.setAttribute("aria-pressed","false");
        line.row.onclick=()=>{
          if(zoom>1){magnify(1);}
          select(line);
          if(this.getBoundingClientRect().top<150)this.scrollIntoView({block:"center"});
        };
        line.row.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();line.row.click()}};
      }
      info.onclick=()=>select(null);
      const magnify=n=>{
        const center=selected?.path[Math.floor(selected.path.length/2)];
        const ratio=n/zoom;
        panX=n===1?0:ratio*(panX-(center?center[0]-canvas.clientWidth/2:0));
        panY=n===1?0:ratio*(panY-(center?center[1]-canvas.clientHeight/2:0));
        zoom=n;
        canvas.style.touchAction=n===1?"pan-y":"none";refresh();
      };
      plus.onclick=()=>magnify(zoom*2);minus.onclick=()=>magnify(zoom/2);
      compass.onclick=()=>{angle=home;magnify(1)};
      mode.onclick=()=>{flat=!flat;mode.textContent=flat?"3D":"2D";magnify(1)};
      canvas.onpointerdown=e=>{
        if(!e.isPrimary)return;
        canvas.setPointerCapture(e.pointerId);down={x:e.clientX,y:e.clientY,panX,panY,angle};
      };
      canvas.onpointermove=e=>{
        if(!down||!e.isPrimary)return;
        const x=e.clientX-down.x,y=e.clientY-down.y;
        if(Math.hypot(x,y)<5&&!down.moved)return;
        down.moved=true;
        if(zoom===1)angle=down.angle-x*Math.PI/canvas.clientWidth;
        else {
          panX=down.panX+x;panY=down.panY+y;
        }
        if(!this.frame)this.frame=requestAnimationFrame(()=>{this.frame=0;refresh()});
      };
      const finish=()=>{
        const moved=down?.moved;
        down=null;
        if(moved)refresh();
      };
      canvas.onpointercancel=e=>{if(e.isPrimary)finish()};
      canvas.onpointerup=e=>{
        if(!down||!e.isPrimary)return;
        const moved=down.moved||Math.hypot(e.clientX-down.x,e.clientY-down.y)>8;
        finish();
        if(moved)return;
        const x=e.offsetX,y=e.offsetY;
        const hit=labels.find(l=>x>=l.left&&x<=l.left+l.width&&y>=l.top&&y<=l.top+18);
        if(hit)return select(hit.line);
        let best=15,nearest;
        for(const line of lines){
          const p=line.path;
          for(let i=1;i<p.length;i++){
            const [a,b]=p[i-1],[u,v]=p[i];
            const X=u-a,Y=v-b,t=Math.max(0,Math.min(1,((x-a)*X+(y-b)*Y)/(X*X+Y*Y)));
            const d=Math.hypot(x-a-t*X,y-b-t*Y);
            if(d<best){best=d;nearest=line;}
          }
        }
        select(nearest);
      };
      let dark=document.documentElement.classList.contains("dark");
      this.theme=new MutationObserver(()=>{
        if(dark!==document.documentElement.classList.contains("dark")){dark=!dark;refresh()}
      });
      this.theme.observe(document.documentElement,{attributes:true,attributeFilter:["class"]});
      this.draw();
    }
  });
}
