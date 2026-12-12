(async () => {
  for (let attempt = 0; attempt < 300 && !window.__agcfPdf?.ready; attempt++)
    await new Promise((resolve) => setTimeout(resolve, 100));
  const viewer = window.__agcfPdf;
  if (!viewer?.ready) return;
  const app = window.PDFViewerApplication;
  let lastJump = Date.now(),
    jumpChecking = false;
  const jumpTimer = setInterval(async () => {
    if (jumpChecking) return;
    jumpChecking = true;
    try {
      const { event } = await request("/api/synctex/jump_poll", {
        since: lastJump,
      });
      if (event) {
        lastJump = event.ts;
        await viewer.jump(event);
      }
    } catch {
    } finally {
      jumpChecking = false;
    }
  }, 1200);
  window.addEventListener("pagehide", () => clearInterval(jumpTimer), {
    once: true,
  });
  const activityTimer = setInterval(
    () =>
      void request("/api/review/activity", { dirty: viewer.isDirty() }).catch(
        () => {},
      ),
    2500,
  );
  window.addEventListener("pagehide", () => clearInterval(activityTimer), {
    once: true,
  });
  const bar = document.getElementById("agcf-pdf-tools");
  const menu = document.createElement("details");
  menu.id = "agcf-research-menu";
  const summary = document.createElement("summary");
  summary.textContent = "PDF 文件";

  menu.append(summary);
  const actions = document.createElement("div");
  actions.id = "agcf-research-actions";
  menu.append(actions);
  bar.append(menu);
  for(const id of ['agcf-pdf-native','agcf-pdf-export'])actions.append(document.getElementById(id));
  document.getElementById('agcf-pdf-export').textContent='下载带标注 PDF 副本';
  const annotationMenu=document.createElement('details');annotationMenu.id='agcf-annotation-menu';
  const annotationSummary=document.createElement('summary');annotationSummary.textContent='更多标注';annotationMenu.append(annotationSummary);
  const annotationActions=document.createElement('div');annotationActions.id='agcf-annotation-actions';annotationMenu.append(annotationActions);
  bar.insertBefore(annotationMenu,bar.querySelector('.agcf-spacer'));
  const add = (text, action, id) => {
    const button = document.createElement("button");
    button.textContent = text;
    button.type = "button";
    if (id) button.id = id;
    button.onpointerdown = (e) => e.preventDefault();
    button.onclick = () => {
      menu.open = false;
      Promise.resolve(action()).catch((e) => say(e.message));
    };
    actions.append(button);
    return button;
  };
  function say(message) {
    document.getElementById("agcf-pdf-state").textContent = message;
  }
  async function request(route, data = {}, method = "POST") {
    const res = await window.__agcfResearchFetch(route, {
      method,
      body: JSON.stringify({
        ...data,
        id: viewer.session,
        pdfPath: viewer.path,
      }),
    });
    const out = await res.json();
    if (!res.ok || out.error) throw Error(out.error || "操作失败");
    return out;
  }
  async function clean() {
    if (viewer.isDirty() && !(await viewer.save()))
      throw Error("请先保存当前标注。");
  }
  const review = document.createElement("aside");
  review.id = "agcf-review";
  review.hidden = true;
  review.setAttribute("aria-label", "PDF 审阅意见");
  document.body.append(review);
  let revision,
    comments = [];
  const loadComments = async () => {
    await clean();
    const out = await request("/api/comments/list");
    revision = out.revision;
    comments = out.comments;
    review.replaceChildren();
    const close = document.createElement("button");
    close.textContent = "关闭审阅";
    close.onclick = () => (review.hidden = true);
    review.append(close);
    const restore = document.createElement("button");
    restore.textContent = "查看重编译前的意见";
    restore.onclick = async () => {
      const backup = await request("/api/review/backup");
      render(backup.comments, true);
    };
    review.append(restore);
    for (const [label, action, available] of [
      ["撤销", "undo", out.canUndo],
      ["重做", "redo", out.canRedo],
    ]) {
      const button = document.createElement("button");
      button.textContent = label;
      button.disabled = !available;
      button.onclick = async () => {
        try {
          await request("/api/comments/" + action, { revision });
          viewer.reload();
        } catch (error) {
          say(error.message);
        }
      };
      review.append(button);
    }
    render(comments);
  };
  function render(items, backup = false) {
    review.querySelectorAll("article,p").forEach((node) => node.remove());
    if (!items.length) {
      const p = document.createElement("p");
      p.textContent = "当前没有审阅意见。";
      review.append(p);
    }
    for (const item of items) {
      const article = document.createElement("article");
      const title = document.createElement("button");
      title.textContent = `第 ${item.page} 页 · ${item.status === "resolved" ? "已处理" : "待处理"} · ${item.type}`;
      title.onclick = () => (app.page = item.page);
      const text = document.createElement("textarea");
      text.value = item.comment || item.selectedText || "";
      text.setAttribute("aria-label", "审阅意见");
      article.append(title, text);
      const action = (label, operation) => {
        const button = document.createElement("button");
        button.textContent = label;
        button.onclick = async () => {
          try {
            await operation();
            await loadComments();
          } catch (error) {
            say(error.message);
          }
        };
        article.append(button);
      };
      if (backup) {
        action("重新附到当前 PDF", async () => {
          await request("/api/comments/add", {
            revision,
            annotation: { ...item, comment: text.value },
          });
          viewer.reload();
        });
      } else {
        action("保存意见", async () => {
          await request("/api/comments/modify", {
            revision,
            commentId: item.id,
            updates: { comment: text.value },
          });
          viewer.reload();
        });
        action(
          item.status === "resolved" ? "重新打开" : "标记处理",
          async () => {
            await request("/api/comments/modify", {
              revision,
              commentId: item.id,
              updates: {
                status: item.status === "resolved" ? "open" : "resolved",
              },
            });
            viewer.reload();
          },
        );
        action("删除", async () => {
          if (confirm("删除这条审阅意见？")) {
            await request("/api/comments/delete", {
              revision,
              commentId: item.id,
            });
            viewer.reload();
          }
        });
      }
      review.append(article);
    }
  }
  const reviewButton=add("审阅意见", async () => {
    review.hidden = !review.hidden;
    if (!review.hidden) await loadComments();
  });
  annotationActions.append(reviewButton);
  const aiButton = add("AI", () => {}, "ai-toggle-btn");
  aiButton.textContent = "问当前文件";
  aiButton.title = "在插件内问当前 PDF；回答保存在本文件的问答面板，不进入主 Agent 对话";
  bar.append(aiButton);
  aiButton.disabled = true;
  const count = document.createElement("span");
  count.id = "ai-msg-count";
  count.style.display = "none";
  bar.append(count);
  const splitter = document.createElement("div");
  splitter.id = "ai-chat-splitter";
  splitter.style.display = "none";
  document.body.append(splitter);
  const aiPane = document.createElement("aside");
  aiPane.id = "ai-chat-pane";
  aiPane.className = "ai-chat-pane";
  aiPane.style.display = "none";
  aiPane.setAttribute("aria-label", "PDF AI 精读");
  document.body.append(aiPane);
  window.appState = { sourcePdf: viewer.path, currentTarget: viewer.path };
  window.scrollToPdfPage = (page) => {
    app.page = page;
  };
  const hiddenPage = document.createElement("input");
  hiddenPage.id = "page-num-input";
  hiddenPage.type = "hidden";
  hiddenPage.value = app.page;
  document.body.append(hiddenPage);
  app.eventBus.on("pagechanging", () => (hiddenPage.value = app.page));
  const aiObserver = new MutationObserver(() =>
    document.body.classList.toggle(
      "ai-pane-open",
      aiPane.style.display !== "none",
    ),
  );
  aiObserver.observe(aiPane, { attributes: true, attributeFilter: ["style"] });
  window.addEventListener("pagehide", () => aiObserver.disconnect(), {
    once: true,
  });
  const aiScript = document.createElement("script");
  aiScript.src = "/research-ai.js";
  aiScript.onload = () => {
    aiButton.disabled = false;
  };
  aiScript.onerror = () => say("AI 面板加载失败，请刷新阅读器。");
  document.body.append(aiScript);
  const askSelection=()=>window.pdfAiChat?.attachFromSelection({kind:'selection',page:app.page,text:getSelection().toString()});
  function selectionRects() {
    const selection = getSelection();
    if (!selection.rangeCount || !selection.toString().trim())
      throw Error("请先选择 PDF 正文。");
    const range = selection.getRangeAt(0);
    const page = range.startContainer.parentElement.closest(".page");
    if (!page) throw Error("请选择 PDF 页面中的文字。");
    const number = Number(page.dataset.pageNumber),
      view = app.pdfViewer.getPageView(number - 1),
      box = page.getBoundingClientRect();
    const pdfBox = view.pdfPage.view,
      width = pdfBox[2] - pdfBox[0],
      height = pdfBox[3] - pdfBox[1];
    const rects = [...range.getClientRects()]
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .map((rect) => {
        const a = view.viewport.convertToPdfPoint(
          rect.left - box.left,
          rect.top - box.top,
        );
        const b = view.viewport.convertToPdfPoint(
          rect.right - box.left,
          rect.bottom - box.top,
        );
        return {
          xRatio: (Math.min(a[0], b[0]) - pdfBox[0]) / width,
          yRatio: 1 - (Math.max(a[1], b[1]) - pdfBox[1]) / height,
          wRatio: Math.abs(b[0] - a[0]) / width,
          hRatio: Math.abs(b[1] - a[1]) / height,
        };
      });
    return {
      page: number,
      textRects: rects,
      selectedText: selection.toString(),
    };
  }
  for (const [label, type] of [
    ["下划线", "underline"],
    ["删除线", "strikethrough"],
  ])
    annotationActions.append(add(label, async () => {
      const selected = selectionRects();
      await clean();
      const out = await request("/api/comments/list");
      await request("/api/comments/add", {
        revision: out.revision,
        annotation: { ...selected, type, comment: "" },
      });
      viewer.reload();
    }));
  let pdfSelection = null;
  const selectionActions = document.createElement('div');
  selectionActions.id = 'agcf-selection-actions';
  selectionActions.hidden = true;
  selectionActions.setAttribute('role', 'toolbar');
  selectionActions.setAttribute('aria-label', 'PDF 选区操作');
  document.body.append(selectionActions);
  function currentSelection() {
    const selection = getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    const layer = range.startContainer.parentElement?.closest('.textLayer');
    const endLayer = range.endContainer.parentElement?.closest('.textLayer');
    if (!layer || layer !== endLayer || !selection.toString().trim()) return null;
    return {text:selection.toString().trim(),page:Number(layer.closest('.page').dataset.pageNumber),range:range.cloneRange()};
  }
  function updateSelectionActions() {
    const selected = currentSelection();
    if (!selected) {selectionActions.hidden=true;return;}
    pdfSelection = selected;
    if (app.pdfViewer.annotationEditorMode !== 0) {selectionActions.hidden=true;return;}
    const bounds = selected.range.getBoundingClientRect();
    selectionActions.hidden=false;
    const size=selectionActions.getBoundingClientRect();
    selectionActions.style.left=Math.max(8,Math.min(innerWidth-size.width-8,bounds.right-size.width))+'px';
    selectionActions.style.top=Math.max(76,Math.min(innerHeight-size.height-24,bounds.bottom+8))+'px';
  }
  document.addEventListener('selectionchange',updateSelectionActions);
  document.getElementById('viewerContainer').addEventListener('scroll',()=>{selectionActions.hidden=true;},{passive:true});
  function restoreSelection() {
    if (!pdfSelection) throw Error('请先选择 PDF 正文。');
    const selection=getSelection();selection.removeAllRanges();selection.addRange(pdfSelection.range);
  }
  const selectionAction=(label,action)=>{
    const button=document.createElement('button');button.type='button';button.textContent=label;
    button.onpointerdown=event=>event.preventDefault();
    button.onclick=()=>{Promise.resolve(action()).catch(error=>say(error.message));};
    selectionActions.append(button);
  };
  selectionAction('批注',()=>{restoreSelection();app.pdfViewer._layerProperties.annotationEditorUIManager.commentSelection('core_fixes_selection');selectionActions.hidden=true;});
  selectionAction('高亮',()=>{restoreSelection();app.pdfViewer._layerProperties.annotationEditorUIManager.highlightSelection('core_fixes_selection');selectionActions.hidden=true;});
  selectionAction('翻译',()=>{const text=pdfSelection?.text;restoreSelection();void window.__agcfTranslateSelection(text);selectionActions.hidden=true;});
  selectionAction('问当前文件',()=>{restoreSelection();askSelection();selectionActions.hidden=true;});
  async function sendToAgent() {
    const selected=currentSelection()||pdfSelection;
    const text=selected?.text || '';
    const page=selected?.page || app.page;
    const payload={path:viewer.path,page,selectedText:text};
    try{await window.__agcfSendToAgent(payload);window.__agcfDeliveryNotice?.('已加入主对话草稿，尚未发送',payload);}catch(error){window.__agcfDeliveryNotice?.(error.message,payload,true);throw error;}
    selectionActions.hidden=true;
  }
  selectionAction('引用并附注',async()=>{const selected=currentSelection()||pdfSelection;if(!selected)return;const comment=await window.__agcfAskComment(selected.text);if(comment===null)return;const payload={path:viewer.path,page:selected.page,selectedText:selected.text+(comment?'\n附注：'+comment:'')};try{await window.__agcfSendToAgent(payload);window.__agcfDeliveryNotice?.('已加入主对话草稿，尚未发送',payload);selectionActions.hidden=true;}catch(error){window.__agcfDeliveryNotice?.(error.message,payload,true);}});
  selectionAction('加入主对话草稿',sendToAgent);
  const agentButton=document.createElement('button');agentButton.type='button';agentButton.id='agcf-pdf-agent';agentButton.textContent='发给 Agent';agentButton.onpointerdown=e=>e.preventDefault();agentButton.onclick=()=>void sendToAgent().catch(e=>say(e.message));bar.append(agentButton);
  agentButton.textContent='加入主对话草稿';
  bar.append(aiButton,agentButton,menu);
  add('刷新 PDF 预览',()=>{if(viewer.isDirty())throw Error('请先保存 PDF 标注，再刷新。');viewer.reload();});
  const detachButton=document.createElement('button');detachButton.type='button';detachButton.id='agcf-pdf-detach';
  const detached=new URLSearchParams(parent.location.search).get('detached')==='1';
  detachButton.textContent=detached?'放回原位':'移出 PDF';detachButton.title=detached?'将当前 PDF 放回插件':'在独立插件窗口中阅读当前 PDF';
  detachButton.onclick=async()=>{
    if(viewer.isDirty()){say('请先保存批注，再移动 PDF。');return;}
    detachButton.disabled=true;
    try{window.flushReadingStateNow?.();if(detached)await parent.__agcfDockWorkbench();else await parent.__agcfOpenPdfWindow({path:viewer.path,viewId:new URL(location.href).searchParams.get('viewId')||'a',page:app.page,scale:app.pdfViewer.currentScaleValue,top:app.pdfViewer.container.scrollTop,left:app.pdfViewer.container.scrollLeft});}catch(error){say(error.message);}finally{detachButton.disabled=false;}
  };
  const modes=document.createElement('div');modes.className='agcf-reader-modes';modes.setAttribute('role','group');modes.setAttribute('aria-label','窗口操作');
  const native=document.getElementById('agcf-pdf-native');native.textContent='原生';detachButton.textContent=detached?'放回':'移出';
  modes.append(native,detachButton);document.getElementById('agcf-pdf-tools').append(modes);
  if(parent.__agcfWindowActions)modes.hidden=true;
  else if(parent.__agcfInstallReaderWindowActions){const release=parent.__agcfInstallReaderWindowActions(native,detachButton);modes.remove();window.addEventListener('pagehide',release,{once:true});}


  let locating = false,
    cropping = false,
    areaReview = false;
  const locate = add("定位 TeX 源码", () => {
    locating = !locating;
    locate.setAttribute("aria-pressed", String(locating));
    say("在 PDF 页面中点击需要定位的正文。");
  });
  locate.hidden=true;
  void request('/api/synctex/info').then(info=>{locate.hidden=!(info.available&&info.hasCli);}).catch(()=>{});
  const areaButton=add("区域批注", () => {
    areaReview = true;
    cropping = true;
    say("拖动框选要批注的图表或公式区域。");
  });
  annotationActions.append(areaButton);
  const crop = add("添加页面图片区域", () => {
    areaReview = false;
    cropping = !cropping;
    crop.setAttribute("aria-pressed", String(cropping));
    say("在图表左上角按下并拖到右下角，松开后附到 AI 问答。");
  });
  crop.id='agcf-ai-crop';document.body.append(crop);
  document.addEventListener(
    "click",
    async (event) => {
      if (!locating) return;
      const page = event.target.closest(".page");
      if (!page) return;
      locating = false;
      locate.setAttribute("aria-pressed", "false");
      event.preventDefault();
      try {
        const number = Number(page.dataset.pageNumber),
          view = app.pdfViewer.getPageView(number - 1),
          box = page.getBoundingClientRect();
        const point = view.viewport.convertToPdfPoint(
            event.clientX - box.left,
            event.clientY - box.top,
          ),
          bounds = view.pdfPage.view;
        const out = await request("/api/synctex/inverse", {
          page: number,
          x: point[0] - bounds[0],
          y: bounds[3] - point[1],
        });
        if (!out.ok) throw Error(out.reason);
        await clean();
        parent.postMessage(
          { type: "agcf-source-location", path: out.texFile, line: out.line },
          location.origin,
        );
        if (parent.__agcfOpenResearchFile)
          await parent.__agcfOpenResearchFile(out.texFile, out.line);
        else if (parent.__agcfWorkbench) {
          const url = new URL("/workbench", parent.location.href);
          url.search = parent.location.search;
          url.searchParams.set("source", out.texFile);
          url.searchParams.set("line", out.line);
          parent.location.href = url.href;
        }
        say(out.texFile + " · 第 " + out.line + " 行");
      } catch (error) {
        say(error.message);
      }
    },
    true,
  );
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!cropping) return;
      const page = event.target.closest(".page");
      if (!page) return;
      event.preventDefault();
      event.stopPropagation();
      const box = page.getBoundingClientRect(),
        canvas = page.querySelector("canvas");
      if (!canvas) return;
      const start = { x: event.clientX - box.left, y: event.clientY - box.top },
        overlay = document.createElement("div");
      overlay.className = "agcf-crop";
      page.append(overlay);
      let end = start;
      const move = (event) => {
        end = {
          x: Math.max(0, Math.min(box.width, event.clientX - box.left)),
          y: Math.max(0, Math.min(box.height, event.clientY - box.top)),
        };
        Object.assign(overlay.style, {
          left: Math.min(start.x, end.x) + "px",
          top: Math.min(start.y, end.y) + "px",
          width: Math.abs(end.x - start.x) + "px",
          height: Math.abs(end.y - start.y) + "px",
        });
      };
      const finish = async () => {
        document.removeEventListener("pointermove", move, true);
        document.removeEventListener("pointerup", finish, true);
        overlay.remove();
        cropping = false;
        crop.setAttribute("aria-pressed", "false");
        const width = Math.abs(end.x - start.x),
          height = Math.abs(end.y - start.y);
        if (width < 3 || height < 3) return;
        const output = document.createElement("canvas");
        const scale = canvas.width / box.width;
        output.width = Math.round(width * scale);
        output.height = Math.round(height * scale);
        output
          .getContext("2d")
          .drawImage(
            canvas,
            Math.min(start.x, end.x) * scale,
            Math.min(start.y, end.y) * scale,
            width * scale,
            height * scale,
            0,
            0,
            output.width,
            output.height,
          );
        if (areaReview) {
          areaReview = false;
          const comment = prompt("请输入区域审阅意见");
          if (!comment) return;
          const number = Number(page.dataset.pageNumber),
            view = app.pdfViewer.getPageView(number - 1),
            bounds = view.pdfPage.view;
          const a = view.viewport.convertToPdfPoint(
              Math.min(start.x, end.x),
              Math.min(start.y, end.y),
            ),
            b = view.viewport.convertToPdfPoint(
              Math.max(start.x, end.x),
              Math.max(start.y, end.y),
            );
          await clean();
          const state = await request("/api/comments/list");
          await request("/api/comments/add", {
            revision: state.revision,
            annotation: {
              page: number,
              type: "area",
              comment,
              rect: {
                xRatio:
                  (Math.min(a[0], b[0]) - bounds[0]) / (bounds[2] - bounds[0]),
                yRatio:
                  1 -
                  (Math.max(a[1], b[1]) - bounds[1]) / (bounds[3] - bounds[1]),
                wRatio: Math.abs(a[0] - b[0]) / (bounds[2] - bounds[0]),
                hRatio: Math.abs(a[1] - b[1]) / (bounds[3] - bounds[1]),
              },
            },
          });
          viewer.reload();
          return;
        }
        await window.pdfAiChat?.attachFromSelection({
          kind: "image",
          page: Number(page.dataset.pageNumber),
          imageB64: output.toDataURL("image/png"),
          note: "PDF 图表区域",
        });
      };
      document.addEventListener("pointermove", move, true);
      document.addEventListener("pointerup", finish, {
        capture: true,
        once: true,
      });
    },
    true,
  );
  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase()==='l' && currentSelection()) {
      event.preventDefault();void sendToAgent().catch(error=>say(error.message));
    }
  });
})();
