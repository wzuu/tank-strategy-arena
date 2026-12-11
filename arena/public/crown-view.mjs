export const markup=`
<div class="client">
  <header class="command-nav">
    <button class="play-tab" id="launch" data-check-intake><i class="play-insignia"><svg aria-hidden="true" viewBox="0 0 24 24"><use href="#sigil-play"/><path class="return-symbol" d="M20 12H4m7-7-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg></i><b>开始游戏</b><i class="tab-notch"></i></button>
    <a class="titlemark" href="/" aria-labelledby="brandName" aria-describedby="brandTagline"><svg class="crest" aria-hidden="true"><use href="#sigil-falcon"/></svg><span id="brandName">坦克策略竞技场</span><small id="brandTagline" class="brand-tagline">AI策略对战，哪个AI才是最强王者</small></a>
    <div class="nav-engraving" aria-hidden="true"><i></i></div>
    <nav aria-label="主导航"><a href="/workbench" data-nav="strategy"><svg aria-hidden="true"><use href="#sigil-crown-strategy"/></svg>策略</a><a href="/tanks" data-nav="tanks"><svg aria-hidden="true"><use href="#sigil-garage"/></svg>坦克</a><a href="/talents" data-nav="talents" data-polar-nav><svg aria-hidden="true"><use href="#sigil-talents"/></svg>天赋</a><a href="/shop" data-nav="shop" data-polar-nav><svg aria-hidden="true"><use href="#sigil-shop"/></svg>商城</a><a href="/history" data-nav="history"><svg aria-hidden="true"><use href="#sigil-history"/></svg>战绩</a><span class="nav-profile"><button id="profileButton" type="button" aria-label="账号设置"></button><span id="profileName" aria-hidden="true"></span></span></nav>
  </header>
  <main class="workspace">
    <aside class="loadout frame">
      <div class="rivet n"></div><div class="rivet s"></div>
      <div class="profile">
        <div class="profile-progress"></div>
        <h2>…</h2>
      </div>
      <section class="armory">
        <div class="small-title"><span>出战配置</span><span class="ready"><i></i>就绪</span></div>
        <div class="veh-case">
          <div class="grid-scope"><i></i></div>
          <svg class="vehicle"><use href="#sigil-vehicle"/></svg>
        </div>
        <div class="load-field"><span>出战坦克</span><strong>未选择</strong></div>
        <div class="load-rule"><i></i></div>
        <div class="load-field"><span>当前策略</span><div class="load-strategy">未绑定</div></div>
      </section>
      <a class="gear-link" href="/tanks"><svg><use href="#sigil-switch"/></svg>调整配置</a>
    </aside>
    <section class="mainstack" id="home" aria-label="战车展廊">
      <div class="offline-reward" role="status" hidden></div>
      <div class="showcase"><aside class="arena-announcement" data-arena-announcement role="status" hidden></aside>
        <img id="art" src="/art-dawn.webp" alt="熔金曙光战车原画"><div class="photo-vignette"></div><div class="art-border"></div>
        <i class="corner lt"></i><i class="corner rt"></i><i class="corner lb"></i><i class="corner rb"></i>
        <div class="plate-caption"><span>战车展廊</span><h2 id="artname">熔金曙光</h2></div>
        <div class="gallery-controls"><button id="prev" aria-label="上一张"><svg><use href="#sigil-chevron"/></svg></button><span id="pips"><button data-slide="0" aria-label="展示熔金曙光" aria-pressed="true"><i aria-hidden="true"></i></button><button data-slide="1" aria-label="展示霜境前哨" aria-pressed="false"><i aria-hidden="true"></i></button><button data-slide="2" aria-label="展示赤炉之心" aria-pressed="false"><i aria-hidden="true"></i></button></span><button id="next" aria-label="下一张"><svg><use href="#sigil-chevron"/></svg></button></div>
      </div>
    </section>
    <aside class="standings" id="standings">
      <section class="ladder frame">
        <div class="module-head"><h2>排行榜</h2><button type="button" class="season-chip" data-nav="leaderboard">完整榜单</button></div>
        <div class="ladder-key"><span>名次 / 参赛者</span><span>积分</span></div>
        <div class="champion"><div class="top-crest"><svg><use href="#sigil-crown"/></svg></div><div><small>第 1 名</small><strong>—</strong></div><b>—</b></div>
        <ol class="board"></ol>
      </section>
      <section class="personal frame">
        <div class="module-head"><h2>我的排名</h2><span class="short-engraving"></span></div>
        <div class="personal-numbers"><div><small>赛季名次</small><strong>—</strong></div><span class="vline"></span><div><small>赛季积分</small><strong>—</strong></div></div>
      </section>
    </aside>
    <section class="mode-screen" id="modes" hidden>
      <div class="section-heading"><div class="heading-mark"><i></i></div><h1>选择对战模式</h1><div class="engraved"></div></div>
      <div class="choices frame">
        <div class="mode-grid">
          <button class="mode-option ranked" data-choice="rank" aria-pressed="true">
            <svg class="card-map" aria-hidden="true"><use href="#sigil-terrain"/></svg>
            <i class="corner lt"></i><i class="corner rt"></i><i class="corner lb"></i><i class="corner rb"></i>
            <div class="selection-state"><i></i><span>已选择</span></div><div class="sigil-altar"><svg><use href="#sigil-rank-sigil"/></svg></div>
            <div class="option-body"><span class="metal-divider"></span><h2>排位</h2><p>与两名对手同场竞技，三局总成绩决定名次，结算赛季积分、金币和经验。</p></div>
          </button>
          <button class="mode-option sim" data-choice="sim" aria-pressed="false">
            <svg class="card-map" aria-hidden="true"><use href="#sigil-flight"/></svg>
            <i class="corner lt"></i><i class="corner rt"></i><i class="corner lb"></i><i class="corner rb"></i>
            <div class="selection-state"><i></i><span>已选择</span></div><div class="sigil-altar"><svg><use href="#sigil-sim-sigil"/></svg></div>
            <div class="option-body"><span class="metal-divider"></span><h2>模拟对战</h2><p>演练出战策略或用示例试玩，结果不计排位。</p></div>
          </button>
          <button class="mode-option polar" data-choice="polar" aria-pressed="false">
            <div class="selection-state"><i></i><span>已选择</span></div>
            <div class="sigil-altar"><svg viewBox="0 0 100 100" aria-hidden="true"><g stroke="#d6f5ff" stroke-width="2.5" fill="none"><path d="m50 5 39 23v44L50 95 11 72V28z"/><path d="M50 18v64M22 34l56 32M22 66l56-32M40 24l10 8 10-8m-20 52 10-8 10 8M22 46l12-5-1-12m34 42-1-12 12-5m-56 0 12 5-1 12m34-42-1 12 12 5"/></g></svg></div>
            <div class="option-body"><span class="metal-divider"></span><h2>极地大乱斗</h2><p>六车十命生存战，单场结算金币和经验。</p></div>
          </button>
          <button class="mode-option frontline" data-choice="frontline" aria-pressed="false">
            <div class="selection-state"><i></i><span>已选择</span></div>
            <div class="sigil-altar"><svg aria-hidden="true"><use href="#sigil-garage"/></svg></div>
            <div class="option-body"><span class="metal-divider"></span><h2>极地战线</h2><p>五车战队交换攻守，攻点或护送，先取两局获胜。</p></div>
          </button>
        </div>
        <div class="confirm-row"><span class="confirm-line"></span><button id="confirm" data-battle-start data-check-intake><svg><use href="#sigil-play"/></svg><b>开始排位</b></button><span class="confirm-line"></span></div>
      </div>
    </section>
    </main></div>`;
const namespaces='<svg aria-hidden="true" width="0" height="0" class="symbol-bank" xmlns="http://www.w3.org/2000/svg">';
const wheel=(x,y,r)=>`<g><ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r*.84}" fill="#26323a" stroke="#87979a" stroke-width="1.7"/><ellipse cx="${x}" cy="${y}" rx="${r*.59}" ry="${r*.56}" fill="url(#steel)" stroke="#18242c" stroke-width="1.4"/><circle cx="${x}" cy="${y}" r="${r*.17}" fill="#d4c69b"/></g>`;
const tickMarks=(cx,cy,r)=>Array.from({length:32},(_,i)=>`<path d="M${cx} ${cy-r}v${i%4===0?7:3}" transform="rotate(${i*11.25} ${cx} ${cy})"/>`).join('');
const contours=Array.from({length:32},(_,i)=>{
  const y=i*13-65;
  const points=Array.from({length:91},(_,j)=>{const x=j*8-60;const h=y+Math.sin(x/53+y/103)*11+Math.cos(x/61-y/97)*8-
    Math.exp(-((x-115)**2/8500+(y-68)**2/7500))*64+Math.exp(-((x-480)**2/7900+(y-120)**2/6700))*69;
    return x.toFixed(1)+','+h.toFixed(1);}).join(' ');return '<polyline points="'+points+'"/>';
}).join('');
const bank=`<defs>
  <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#885f31"/><stop offset=".23" stop-color="#e8cf91"/><stop offset=".43" stop-color="#fff2b3"/><stop offset=".58" stop-color="#ac814b"/><stop offset=".79" stop-color="#d3b67a"/><stop offset="1" stop-color="#695334"/></linearGradient>
  <linearGradient id="teal" x2=".8" y2="1"><stop stop-color="#235c64"/><stop offset=".48" stop-color="#15383d"/><stop offset="1" stop-color="#091b23"/></linearGradient>
  <linearGradient id="silver" x2=".8" y2="1"><stop stop-color="#d7e1d7"/><stop offset=".4" stop-color="#91a5a5"/><stop offset=".65" stop-color="#51676c"/><stop offset="1" stop-color="#aaafa0"/></linearGradient>
  <linearGradient id="steel" x2=".9" y2=".9"><stop stop-color="#abbab6"/><stop offset=".38" stop-color="#677c80"/><stop offset=".65" stop-color="#36484d"/><stop offset="1" stop-color="#18292d"/></linearGradient>
  <linearGradient id="gem" x2="1" y2="1"><stop stop-color="#effff3"/><stop offset=".33" stop-color="#9be4cd"/><stop offset=".52" stop-color="#439490"/><stop offset="1" stop-color="#20454c"/></linearGradient>
  <linearGradient id="banner" x2=".85" y2="1"><stop stop-color="#a78b5b"/><stop offset=".22" stop-color="#656448"/><stop offset=".6" stop-color="#264349"/><stop offset="1" stop-color="#0b222d"/></linearGradient>
</defs>
<symbol id="sigil-falcon" viewBox="0 0 110 120">
  <path d="M11 28 2 23l8 27 10 8-5-12 11 9-5-17zM99 28l9-5-8 27-10 8 5-12-11 9 5-17z" fill="url(#gold)" stroke="#483e2e" stroke-width="1.5"/>
  <path d="m55 5 12 14 22-7-6 20-28 8-28-8-6-20 22 7z" fill="url(#gold)" stroke="#302d24" stroke-width="2"/>
  <path d="m28 19 16 6 11-13 11 13 16-6-3 8-24 8-24-8z" fill="#254045"/>
  <path d="M55 25c9 8 21 10 36 10l-4 36c-1 18-16 30-32 44-18-14-31-26-33-44l-4-36c15 0 27-3 37-10z" fill="url(#gold)" stroke="#392e24" stroke-width="2"/>
  <path d="M55 31c9 6 18 9 30 9l-4 30c-1 15-12 25-26 38-14-13-25-23-27-38l-4-30c12 0 23-4 31-9z" fill="url(#teal)" stroke="#172a2b" stroke-width="2"/>
  <path d="M55 36c8 6 17 8 25 8l-4 26c-2 13-11 22-21 32-11-10-20-19-21-32l-4-26c9-1 17-3 25-8z" fill="none" stroke="#bba372" opacity=".76"/>
  <path d="m35 55 22 8-10-12 20 6 10 8-13 2-4 12-8 13 2-19-11 4 7-8-15-14z" fill="url(#gold)" stroke="#292d2d" stroke-width="1.3"/>
  <path d="m48 57 16 5-7 2z" fill="#f6edc5"/><path d="m63 63 7 1-4 2z" fill="#80dbc9"/>
  <path d="m52 23 3-6 3 6-3 3z" fill="url(#gem)"/>
</symbol>
<symbol id="sigil-crown" viewBox="0 0 72 72">
 <path d="m36 2 29 16-7 34-22 17L14 52 7 18z" fill="url(#gold)" stroke="#141d1b"/>
 <path d="m36 7 23 13-6 28-17 15-17-15-6-28z" fill="#413c2c" stroke="#f2d29a"/>
 <path d="m36 12 18 10-5 23-13 12-13-12-5-23z" fill="#2d342d" stroke="#9c8050" stroke-width=".7"/>
 <path d="m19 26 10 6 7-13 7 13 10-6-5 17H24zM25 46h22v3H25z" fill="url(#gold)"/>
 <path d="m33 32 3-5 3 5-3 4z" fill="#925533"/>
</symbol>
<symbol id="sigil-terrain" viewBox="0 0 600 310"><g fill="none" stroke="currentColor" stroke-width=".8">${contours}</g></symbol>
<symbol id="sigil-flight" viewBox="0 0 600 310">
 <g fill="none" stroke="currentColor" stroke-width=".8"><path d="m10 250 52-60 59 8 41-82 52-11 18-44m172 115 36-82 67-5 22-41 82 24" stroke-dasharray="5 5"/>
 <path d="m-5 235 56-67 42 15 61-75 47-17 15-48m191 139 45-77 62-6 23-36 70 20"/>
 <circle cx="100" cy="173" r="33"/><circle cx="100" cy="173" r="44" stroke-dasharray="2 6"/><circle cx="465" cy="98" r="27"/><circle cx="465" cy="98" r="37" stroke-dasharray="2 6"/>
 <path d="M78 173h44m-22-22v44m347-97h36m-18-18v36m45 43 9-11 9 11-9 10zm-477 59 8-9 8 9-8 9z"/>
 </g>
</symbol>
<symbol id="sigil-rank-sigil" viewBox="0 0 200 158">
  <g fill="none" stroke="#ad8f56" opacity=".64"><path d="m100 6 68 68-68 68-68-68zM100 14l60 60-60 60-60-60z"/><circle cx="100" cy="74" r="53"/><path d="M26 74h18m112 0h18M100 1v15m0 117v16"/></g>
 <path d="m41 43 41 13-6 63-16-13-18 4 3-54zM159 43l-41 13 6 63 16-13 18 4-3-54z" fill="#3b4c47" stroke="#b89860" stroke-width="2"/>
  <path d="m47 50 26 10-4 44-10-8-10 3zM153 50l-26 10 4 44 10-8 10 3z" fill="url(#banner)"/>
  <path d="m100 21 34 16-7 65-27 36-27-36-7-65z" fill="url(#gold)" stroke="#342e27" stroke-width="2"/>
  <path d="m100 28 27 13-6 59-21 28-21-28-6-59z" fill="url(#teal)" stroke="#d5b984"/>
  <path d="m100 35 19 10-5 51-14 21-14-21-5-51z" fill="none" stroke="#9d8c64"/>
  <path d="m84 58 11 6 5-13 6 13 11-6-5 22H89zM90 84h21l-2 5H91z" fill="url(#gold)"/>
  <path d="m100 95 4 5-4 7-4-7z" fill="url(#gem)"/>
 <g fill="url(#gold)" stroke="#6a6149" stroke-width=".6"><path d="m37 61-8-7 4 16 6 7zm1 17-9-6 6 16 6 5zm0 17-8-5 9 18 3 1zm125-34 8-7-4 16-6 7zm-1 17 9-6-6 16-6 5zm0 17 8-5-9 18-3 1z"/>
 <path d="m75 26 15 4 10-15 10 15 15-4-6 9-19-6-19 6z"/></g>
 <g fill="none" stroke="#c3b389" opacity=".8"><path d="m56 66 5 4 4-3m-10 8 6 4 3-3m81-10-5 4-4-3m10 8-6 4-3-3M89 99l11 18 11-18"/></g>
</symbol>
<symbol id="sigil-sim-sigil" viewBox="0 0 200 158">
 <g fill="none" stroke="#7bc4bf"><circle cx="100" cy="77" r="55" opacity=".38"/><circle cx="100" cy="77" r="49" stroke-width="1.4"/><g opacity=".65">${tickMarks(100,77,54)}</g>
 <path d="m100 5 63 72-63 72-63-72z" opacity=".52"/><path d="M24 77h26m100 0h26M100 3v23m0 101v24" stroke="#c4b384"/></g>
 <path d="m100 28 11 30 28 19-28 9-11 40-11-40-28-9 28-19z" fill="url(#silver)" stroke="#c0c5a8" stroke-width="1.2"/>
 <path d="m100 37 1 39-12 5 8-23zM134 77l-33-1 7 9zm-34 39 1-40-6 14" fill="#345760"/>
 <circle cx="100" cy="77" r="14" fill="#1f3d45" stroke="#cfb983" stroke-width="2"/><path d="m100 66 10 11-10 11-10-11z" fill="url(#gem)"/>
</symbol>
<symbol id="sigil-vehicle" viewBox="0 0 260 128">
 <ellipse cx="128" cy="103" rx="100" ry="15" fill="#020e13" opacity=".8"/>
 <path d="m38 75 92-16 78 18-13 24-86 14-55-10z" fill="#273137" stroke="#17262b" stroke-width="3"/>
 <path d="m37 77 81 10 79-12 14 6-11 20-88 16-65-13-11-15z" fill="#152128" stroke="#798887" stroke-width="2"/>
 <path d="m55 89 61 7 84-14 6 4-8 13-85 15-54-11-9-7z" fill="#111e25" stroke="#586b6f" stroke-width="2"/>
 <path d="m34 73 85-19 81 16 16 12-95 17-87-15z" fill="url(#steel)" stroke="#a2a89d" stroke-width="1.4"/>
 <path d="m37 74 78 13 95-15-85-15z" fill="#698184"/><path d="m118 89 90-16 6 8-94 16z" fill="#41575b"/>
 <path d="m39 76 74 14v7L36 83z" fill="#526a70"/>
 <g transform="matrix(1,-.16,0,1,0,0)">${[116,131,146,161,176,191].map(x=>wheel(x,123,6.5)).join('')}</g>
 <path d="m45 88 58 11 1 11-51-10z" fill="#354a50" stroke="#66757a"/><path d="m53 91 41 8m-38-4 39 7" fill="none" stroke="#819196" stroke-width="1"/>
 <path d="m61 68 40-10 48 7-30 12z" fill="#405357"/><g stroke="#142f37" stroke-width="2"><path d="m65 68 33-8m-25 10 33-9m-23 11 32-9m-22 11 32-9"/></g>
 <path d="m87 59 13-18 45-8 40 10 5 22-44 13-49-8z" fill="url(#steel)" stroke="#a5b6b1" stroke-width="1.7"/>
 <path d="m99 43 44-9 38 10-43 12z" fill="#9daaa3"/><path d="m143 58 40-12 4 18-42 11z" fill="#4d666a"/>
 <path d="m99 48 39 11 2 14-41-7z" fill="#637a7c"/><path d="m108 43 22 4 14-4-18-5z" fill="#32494c" stroke="#a1aaa0"/>
 <path d="m105 48 13 4v6l-12-4zm20 6 9 2v7l-10-3zm19 11 11-4v6l-11 4z" fill="#344f55" stroke="#a6b1aa" stroke-width=".8"/>
 <path d="m68 77 18 3m3 0 17 3m21 9 12-2m6-1 11-2m5-1 12-2m5 0 12-2" fill="none" stroke="#b4b1a2" stroke-width="1.5"/>
 <path d="m147 51 11-6 66-23 9 2 1 6-72 30-13 1z" fill="url(#steel)" stroke="#b0bbb0" stroke-width="1.3"/>
 <path d="m221 24 15-7 10 3 2 7-16 8-7-2z" fill="#687f81" stroke="#b1c0b6"/><path d="m237 19 7 2 2 5-8-1z" fill="#15262b"/>
 <path d="m158 62 9-3-3 6-7 2z" fill="#6cd0c6"/><path d="m46 79 9 1 2 3-11-1z" fill="#d1cba1"/>
</symbol>
<symbol id="sigil-crown-strategy" viewBox="0 0 32 32"><path d="M4 25 10 7l11 5 7-5-6 18-10-5zM10 7l2 13m9-8 1 13"/></symbol>
<symbol id="sigil-garage" viewBox="0 0 32 32"><path d="m4 20 5-5h12l7 5-3 5H7l-4-4zM10 15l2-6h7l3 5m-2-2 9-3M8 21h15"/></symbol>
<symbol id="sigil-talents" viewBox="0 0 32 32"><path d="m16 3 4 5-4 4-4-4zm0 9v6M6 21v-5h20v5m-24 4 4-4 4 4-4 4zm20 0 4-4 4 4-4 4z"/></symbol>
<symbol id="sigil-shop" viewBox="0 0 32 32"><path d="m4 13 3-8h18l3 8m-24 0c0 4 6 5 8 0 2 5 6 5 8 0 2 5 8 4 8 0M6 17v10h20V17M13 27v-7h6v7"/></symbol>
<symbol id="sigil-history" viewBox="0 0 32 32"><path d="M6 12a11 11 0 1 1-1 9m0-15v7h7m4-6v9l6 3"/></symbol>
<symbol id="sigil-play" viewBox="0 0 22 22"><path d="m6 3 13 8L6 19z" fill="currentColor" stroke="none"/></symbol>
<symbol id="sigil-chevron" viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></symbol>
<symbol id="sigil-swords" viewBox="0 0 36 36"><path d="m6 5 5 1 17 20-2 2L6 10zm24 0-5 1L8 26l2 2 20-18zM5 23l8 7m10-1 7-7m-6 6 6 5m-19-5-6 5"/></symbol>
<symbol id="sigil-radar" viewBox="0 0 36 36"><circle cx="18" cy="18" r="12"/><circle cx="18" cy="18" r="6"/><path d="M18 2v6m0 20v6M2 18h6m20 0h6m-16 0 8-8"/></symbol>
<symbol id="sigil-wing" viewBox="0 0 32 32"><path d="m4 6 15 8-5-8 14 11-9 3-5 9 1-10-6 1 4-4z" fill="currentColor" stroke="none"/></symbol>
<symbol id="sigil-switch" viewBox="0 0 32 32"><path d="M4 10h21m-5-5 5 5-5 5m8 7H7m5-5-5 5 5 5"/></symbol>`;
export const symbols=namespaces+bank+'</svg>';
