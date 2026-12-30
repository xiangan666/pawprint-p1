/* Deliberately small Markdown subset. No HTML parsing, remote links, scripts
 * or automatically loaded resources, including in streamed and pasted text. */
(() => {
  'use strict';
  window.PawFormat=({make,icon,toast})=>{
    function button(label,symbol,click,cls='mini',text='') {
      const b=make('button',cls);b.title=label;b.setAttribute('aria-label',label);b.onclick=click;
      if(symbol) b.append(icon(symbol));if(text) b.append(text);return b;
    }
    function copy(text) {
      const field=make('textarea','chat-copy-source');field.value=text;field.readOnly=true;
      const prev=document.activeElement;document.body.append(field);field.select();field.setSelectionRange(0,text.length);
      try {if(!document.execCommand('copy')) throw Error();toast('已复制');}
      catch {toast('请长按选择文字复制');} finally {field.remove();prev?.focus({preventScroll:true});}
    }
    function inline(node,line) {
      const tokens=/(`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*)/g;
      let at=0,m;
      while((m=tokens.exec(line))) {
        const token=m[0],tag=token[0]==='`'?'code':token[0]==='~'?'del':token[1]==='*'?'strong':'em',n=tag==='code'||tag==='em'?1:2;
        node.append(line.slice(at,m.index),make(tag,'',token.slice(n,-n)));at=tokens.lastIndex;
      }
      node.append(line.slice(at));return node;
    }
    function markdown(node,text) {
      const lines=text.replace(/\r\n?/g,'\n').split('\n');
      // Keep pathological output readable without generating huge DOM trees.
      if(lines.length>2400||text.length>96000||(text.match(/[`~*|]/g)||[]).length>8000) {node.textContent=text;return;}
      const cells=line=>line.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim());
      let list,paragraph;
      for(let i=0;i<lines.length;i++) {
        const line=lines[i],start=line.match(/^\s*```([^`]*)$/),heading=line.match(/^(#{1,6})\s+(.+)/),bullet=line.match(/^\s*([-*+]|\d+[.)])\s+(.+)/);
        if(!bullet) list=null;
        if(start) {
          const chunk=[];while(++i<lines.length&&!/^\s*```\s*$/.test(lines[i])) chunk.push(lines[i]);
          const block=make('div','snippet'),head=make('div','chat-row'),source=chunk.join('\n');
          head.append(make('strong','',start[1].trim().slice(0,35)||'纯文本'),button('复制代码','ic-copy-chat',()=>copy(source),'mini','复制'));
          block.append(head,make('pre','',source));node.append(block);
        } else if(line.includes('|')&&lines[i+1]?.includes('|')&&cells(lines[i+1]).every(x=>/^:?-{2,}:?$/.test(x))) {
          const wrap=make('div','md-table'),table=make('table','');let header=true;
          do {
            const tr=make('tr','');for(const cell of cells(lines[i])) tr.append(inline(make(header?'th':'td',''),cell));
            table.append(tr);if(header) i++;header=false;
          } while(lines[i+1]?.includes('|')&&++i);
          wrap.append(table);node.append(wrap);
        } else if(heading) node.append(inline(make(heading[1].length<3?'h3':'h4',''),heading[2]));
        else if(bullet) {
          const tag=bullet[1].length===1?'ul':'ol';
          if(list?.localName!==tag) {list=make(tag,'');node.append(list);}
          list.append(inline(make('li',''),bullet[2]));
        } else if(/^>/.test(line)) node.append(inline(make('blockquote',''),line.replace(/^>\s?/,'')));
        else if(/^[-_]{3,}$/.test(line.trim())) node.append(make('hr',''));
        else if(line.trim()) {
          if(!paragraph) {paragraph=make('p','');node.append(paragraph);}else paragraph.append('\n');
          inline(paragraph,line);continue;
        }
        paragraph=null;
      }
    }
    function thoughts(text,open=false) {
      const el=make('details','thought'),summary=make('summary','');el.open=open;
      summary.append(icon('brain'),make('span','','思考内容'),icon('down'));
      el.append(summary,make('div','',text));return el;
    }
    return {markdown,button,copy,thoughts};
  };
})();
