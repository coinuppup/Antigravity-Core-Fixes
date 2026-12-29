/* Image metrics adapted from rimesekai/antigravity-file-preview (MIT),
 * src/utils/imageLayout.ts. Copyright (c) 2026 rimesekai.
 * License: assets/licenses/antigravity-file-preview-MIT.txt.
 * Changes: plain JS, very tall-image fit, shared local path helpers. */
(() => {
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  function normalizePath(raw) {
    if (typeof raw !== 'string' || !raw || raw.includes('\0')) return null;
    let value=raw;
    if (/^file:/i.test(value)) {
      try {
        const uri=new URL(value);
        if (uri.hostname && uri.hostname!=='localhost') return null;
        value=decodeURIComponent(uri.pathname);
        if (/^\/[a-z]:\//i.test(value)) value=value.slice(1);
      } catch { return null; }
    } else if (/^[a-z][\w+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value)) return null;
    return /^[a-z]:[\\/]/i.test(value) ? value.replace(/\//g,'\\') : value.startsWith('/') ? value : null;
  }
  function resolveLocalFileLink(href,base){
    if(typeof href!=='string'||!href||href.startsWith('#')||!base)return null;
    if(/^[a-z][\w+.-]*:/i.test(href)&&!/^file:/i.test(href)&&!/^[a-z]:[\\/]/i.test(href))return null;
    const fileURI=value=>{if(/^file:/i.test(value))return value;value=value.replaceAll('\\','/');if(value.startsWith('//')){const parts=value.slice(2).split('/');return 'file://'+parts.shift()+'/'+parts.map(encodeURIComponent).join('/');}return 'file://'+(/^[a-z]:/i.test(value)?'/':'')+value.split('/').map(encodeURIComponent).join('/');};
    try{const target=new URL(/^[a-z]:[\\/]/i.test(href)?fileURI(href):href.replaceAll('\\','/'),fileURI(base));if(target.protocol!=='file:')return null;
      let path=decodeURIComponent(target.pathname);if(!/\.(?:md|markdown|pdf|png|jpe?g|gif|webp|bmp|ico|avif|svg|tiff?|docx?|pptx?|xlsx?|xlsm|ods|csv|tsv|txt|log|json|ya?ml|toml|ini|xml|html?|py|js|ts|css|tex|bib|ris|zip|7z)$/i.test(path))return null;
      if(target.hostname&&target.hostname!=='localhost')path='//'+target.hostname+path;else if(/^\/[a-z]:\//i.test(path))path=path.slice(1);
      return {path,hash:target.hash,uri:target.href};
    }catch{return null;}
  }
  function normalizeImageRotation(deg) {
    if (!Number.isFinite(deg)) return 0;
    const mod=((Math.round(deg/90)*90)%360+360)%360;
    return mod===90||mod===180||mod===270?mod:0;
  }
  function computeImageDisplayMetrics(input) {
    const rotation=normalizeImageRotation(input.rotation), quarter=rotation===90||rotation===270;
    const natW=Math.max(1,Number.isFinite(input.naturalWidth)?input.naturalWidth:1);
    const natH=Math.max(1,Number.isFinite(input.naturalHeight)?input.naturalHeight:1);
    const rotatedNatW=quarter?natH:natW,rotatedNatH=quarter?natW:natH;
    const availW=Math.max(32,(Number.isFinite(input.viewportWidth)?input.viewportWidth:0)-Math.max(0,input.paddingX??32));
    const availH=Math.max(32,(Number.isFinite(input.viewportHeight)?input.viewportHeight:0)-Math.max(0,input.paddingY??32));
    const raw=input.fitMode?Math.min(1,availW/rotatedNatW,availH/rotatedNatH):(Number.isFinite(input.zoom)&&input.zoom>0?input.zoom:1);
    const scale=clamp(raw,input.fitMode?0.001:0.1,8);
    const boxWidth=Math.max(1,Math.round(natW*scale)),boxHeight=Math.max(1,Math.round(natH*scale));
    return {rotation,scale,boxWidth,boxHeight,rotatedWidth:quarter?boxHeight:boxWidth,rotatedHeight:quarter?boxWidth:boxHeight};
  }
  const encode_col = c => { let out='';for(c++;c>0;c=Math.floor((c-1)/26))out=String.fromCharCode(65+(c-1)%26)+out;return out; };
  const encode_cell = ({r,c}) => encode_col(c)+String(r+1);
  const decode_cell = value => {const m=String(value).replace(/\$/g,'').match(/^([A-Z]+)([1-9]\d*)$/i);if(!m)throw Error('工作表地址无效。');let c=0;for(const ch of m[1].toUpperCase())c=c*26+ch.charCodeAt(0)-64;return {r:Number(m[2])-1,c:c-1};};
  const decode_range = value => {const parts=String(value).split(':');return {s:decode_cell(parts[0]),e:decode_cell(parts[1]||parts[0])};};
  const tableCoordinates=Object.freeze({encode_col,encode_cell,decode_cell,decode_range});
  function diffLines(text) {
    let oldLine=0,newLine=0,inHunk=false;
    return String(text).replace(/\n$/,'').split('\n').map(text=>{
      const hunk=text.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if(text.startsWith('diff --git ')){inHunk=false;return {type:'meta',text};}
      if(hunk){oldLine=Number(hunk[1]);newLine=Number(hunk[2]);inHunk=true;return {type:'hunk',text};}
      if(!inHunk)return {type:'meta',text};
      if(text.startsWith('+'))return {type:'add',text,oldLine:null,newLine:newLine++};
      if(text.startsWith('-'))return {type:'del',text,oldLine:oldLine++,newLine:null};
      if(text.startsWith(' '))return {type:'context',text,oldLine:oldLine++,newLine:newLine++};
      return {type:'meta',text};
    });
  }
  // Prefer the current file region, never the chat navigation breadcrumbs.
  const fileSelectors = Object.freeze({
    breadcrumbs: 'nav[aria-label="File path breadcrumbs"],nav[aria-label="文件路径面包屑导航"]',
    viewer: '[role="region"][aria-label="File Viewer"],[role="region"][aria-label="文件查看器"]',
  });
  window.__agcfPreviewHelpers=Object.freeze({fileSelectors,resolveLocalFileLink,diffLines,normalizePath,basename:p=>String(p).split(/[/\\]/).pop(),tableCoordinates,extension:p=>(String(p).match(/\.([^./\\]+)$/)?.[1]||'').toLowerCase(),computeImageDisplayMetrics});
})();
