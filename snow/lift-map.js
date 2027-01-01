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

if (typeof module !== "undefined") module.exports = matchLiftRoutes;

if (typeof customElements !== "undefined") {
  let routes, terrain;
  function relief(region) {
    if (terrain?.region === region) return terrain.ready;
    const get = ext => fetch(region.terrain + ext + (region.rev || "")).then(r => {
      if (!r.ok) throw Error("No terrain");
      return ext === ".json" ? r.json() : r.arrayBuffer();
    });
    const ready = Promise.all([get(".json"), get(".bin")]).then(([m,buf]) => {
      const z = new Uint16Array(buf), n = m.columns;
      return (lon,lat) => {
        const x = (lon-m.lon_w)/(m.lon_e-m.lon_w)*(n-1), y = (m.lat_n-lat)/(m.lat_n-m.lat_s)*(m.rows-1);
        if (x<0 || y<0 || x>=n-1 || y>=m.rows-1) return 0;
        const i = Math.floor(y)*n + Math.floor(x), a=x%1, b=y%1;
        return (z[i]*(1-a)+z[i+1]*a)*(1-b)+(z[i+n]*(1-a)+z[i+n+1]*a)*b;
      };
    }).catch(() => null);
    terrain = {region,ready};
    return ready;
  }

  // Paint the local height field only when the map is resized or zoomed.
  function hillshade(w,h,at,dark) {
    const layer = document.createElement("canvas");
    layer.width=w; layer.height=h;
    const ctx=layer.getContext("2d"), img=ctx.createImageData(w,h);
    const z = new Float32Array(w*h);
    let low=Infinity, high=-Infinity;
    for(let j=0;j<h;j++) for(let i=0;i<w;i++) {
      const v=at(i,j);
      z[j*w+i]=v; low=Math.min(low,v); high=Math.max(high,v);
    }
    // Smooth the transitions between neighboring DEM cells, especially at high zoom.
    const temp = new Float32Array(z.length), radius = Math.max(3,Math.round(h/28));
    function smooth(src,dst,rows,cols,stride,step) {
      for(let row=0;row<rows;row++) {
        const start=row*stride;
        let sum=0;
        for(let i=-radius;i<=radius;i++)sum+=src[start+Math.max(0,i)*step];
        for(let i=0;i<cols;i++) {
          dst[start+i*step]=sum/(2*radius+1);
          sum+=src[start+Math.min(cols-1,i+radius+1)*step]-src[start+Math.max(0,i-radius)*step];
        }
      }
    }
    smooth(z,temp,h,w,w,1);
    smooth(temp,z,w,h,1,w);
    const range=Math.max(20,high-low), step=range/16;
    for(let i=0;i<z.length;i++) {
      const dx=i%w ? z[i]-z[i-1] : 0, dy=i>=w ? z[i]-z[i-w] : 0;
      const slope=Math.hypot(dx,dy), line=Math.min(z[i]%step,step-z[i]%step);
      const shade=(z[i]-low)/range*.42 + .24*Math.tanh((dx+dy)*h/range) - .28*Math.max(0,1-line/(slope+.001));
      const base=dark ? 41+shade*27 : 216+shade*44;
      const k=i*4; img.data[k]=base-9; img.data[k+1]=base+2; img.data[k+2]=base+10; img.data[k+3]=255;
    }
    ctx.putImageData(img,0,0);
    return layer;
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
      const height=relief(REGIONS[regionOf(resort)]);
      routes ||= fetch("data/lifts.json").then(r=>r.json()).catch(()=>{routes=null;return {};});
      const paths=(await routes)[resort.key];
      if (!this.isConnected || !paths?.length) {this.hidden=true;return;}
      const rows=[...this.parentElement.querySelectorAll("[data-lift]")];
      const matches=matchLiftRoutes(resort.key,paths,rows.map(r=>r.firstElementChild.textContent));
      const lines=paths.map(([name,ref,points],i)=>{
        const row=rows[matches[i]];
        return {points,row,kind:row?.dataset.lift || "unknown",
          name:row?.firstElementChild.textContent || name || (ref ? "Lift "+ref : "Unnamed lift")};
      });
      this.innerHTML=`<div class="lm-frame"><canvas aria-label="Lift routes"></canvas>
        <div class="lm-north" aria-hidden="true">N</div>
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
      let selected, zoom=1, cx=midX, cy=midY, background, sample, project, factor;
      const colors=()=>Object.fromEntries([...legend.querySelectorAll("i")].map(el=>[el.className.slice(2),getComputedStyle(el).backgroundColor]));
      this.draw=()=>{
        const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio,3);
        if (!w || !h) return;
        const dark=document.documentElement.classList.contains("dark");
        factor=zoom*Math.min((w-78)/Math.max(1,dx),(h-52)/Math.max(1,dy));
        project=(x,y)=>[(x-cx)*factor+w/2,(y-cy)*factor+h/2];
        if (canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)) {
          canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);background=null;
        }
        ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
        if(sample) {
          const lonScale=111195*Math.cos(resort.lat*Math.PI/180);
          background ||= hillshade(w,h,(x,y)=>sample(resort.lon+(cx+(x-w/2)/factor)/lonScale,resort.lat-(cy+(y-h/2)/factor)/111195),dark);
          ctx.drawImage(background,0,0,w,h);
        }
        const palette=colors(), halo=dark?"#101921":"#fff";
        ctx.lineCap="round";ctx.lineJoin="round";
        function paint(line) {
          const active=line===selected, pts=line.points;
          ctx.globalAlpha=selected && !active ? .36 : 1;
          ctx.beginPath();
          for(let i=0;i<pts.length;i+=2) ctx.lineTo(...project(pts[i],pts[i+1]));
          ctx.strokeStyle=halo;ctx.lineWidth=active?8:4.8;ctx.stroke();
          ctx.strokeStyle=palette[line.kind];ctx.lineWidth=active?4.5:2.6;
          if(line.kind==="unknown") ctx.setLineDash([3,5]);
          ctx.stroke();ctx.setLineDash([]);
          for(const i of [0,pts.length-2]){
            ctx.beginPath();ctx.arc(...project(pts[i],pts[i+1]),active?4:2.6,0,Math.PI*2);
            ctx.fillStyle=halo;ctx.fill();ctx.lineWidth=active?2.6:1.7;ctx.stroke();
          }
        }
        lines.forEach(l=>{if(l!==selected)paint(l)});
        if(selected)paint(selected);
        ctx.globalAlpha=1;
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
          if(zoom>1){zoom=1;cx=midX;cy=midY;background=null;}
          select(line);
          if(this.getBoundingClientRect().top<150)this.scrollIntoView({block:"center"});
        };
        line.row.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();line.row.click()}};
      }
      info.onclick=()=>select(null);
      const magnify=n=>{
        zoom=n;
        if(n===1){cx=midX;cy=midY;}
        else if(selected){
          const p=selected.points;
          cx=(p[0]+p.at(-2))/2;cy=(p[1]+p.at(-1))/2;
        }
        canvas.style.touchAction=n===1?"pan-y":"none";refresh();
      };
      plus.onclick=()=>magnify(zoom*2);minus.onclick=()=>magnify(zoom/2);
      let down;
      canvas.onpointerdown=e=>{
        if(!e.isPrimary)return;
        canvas.setPointerCapture(e.pointerId);down={x:e.clientX,y:e.clientY,cx,cy};
      };
      canvas.onpointermove=e=>{
        if(!down||!e.isPrimary||zoom===1)return;
        const x=e.clientX-down.x,y=e.clientY-down.y;
        if(Math.hypot(x,y)<5)return;
        down.moved=true;
        cx=midX+Math.max(-dx/2,Math.min(dx/2,down.cx-midX-x/factor));
        cy=midY+Math.max(-dy/2,Math.min(dy/2,down.cy-midY-y/factor));
        if(!this.frame)this.frame=requestAnimationFrame(()=>{this.frame=0;refresh()});
      };
      canvas.onpointercancel=()=>{down=null};
      canvas.onpointerup=e=>{
        if(!down||!e.isPrimary)return;
        const moved=down.moved||Math.hypot(e.clientX-down.x,e.clientY-down.y)>8;
        down=null;if(moved||!project)return;
        const x=e.offsetX,y=e.offsetY;
        let best=15,nearest;
        for(const line of lines){
          const p=line.points;
          for(let i=2;i<p.length;i+=2){
            const [a,b]=project(p[i-2],p[i-1]),[u,v]=project(p[i],p[i+1]);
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
      sample=await height;
      if(this.isConnected)refresh();
    }
  });
}
