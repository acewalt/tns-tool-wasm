(() => {
  'use strict';
  let active = null;
  window.TnsLuaLayoutFrame = {
    async start(options) {
      active?.close();
      const canvas = document.querySelector('canvas'), log = document.querySelector('pre'), error = document.querySelector('[role=alert]');
      let runtime, disposed = false, dimensions = '', diagnosticTimer, lastDiagnostic='';
      error.textContent='';error.hidden=true;log.textContent='';
      document.documentElement.lang = options.language || 'en';
      // Native math/var calls run synchronously in the document owner's
      // problem session. Source, Lua globals, images and timers stay local.
      let mathSession=options.mathSession,symbols=options.symbols;
      if(options.isolatedDiscovery){
        const input=symbols||{};symbols=structuredClone(Object.fromEntries(Object.entries(input).filter(([k])=>k!=='resources')));
        symbols.resources=(input.resources||[]).map(r=>{if(!r.canvas)return {...r};const canvas=document.createElement('canvas');canvas.width=r.canvas.width;canvas.height=r.canvas.height;canvas.getContext('2d').drawImage(r.canvas,0,0);return {...r,canvas};});
        mathSession=window.TnsTiBasicMath?.createSession?.({language:options.language||'en',angleMode:'RAD'});
        if(mathSession){const values=options.mathSession?.variables||symbols.variables||{};for(const [name,value] of Object.entries(values))try{mathSession.variables[name.toLowerCase()]=structuredClone(value);}catch{/* Non-cloneable values cannot be shared with a probe. */}}
      }
      window.documentCalculatorMathSession = () => mathSession;
      const size = () => ({ width: Math.max(1, document.documentElement.clientWidth), height: Math.max(1, document.documentElement.clientHeight) });
      Object.assign(canvas, size());
      const resize = () => {
        if (disposed) return;
        const next = size(), key = `${next.width}:${next.height}`;
        if (key === dimensions) return;
        dimensions = key; runtime?.resize(next.width, next.height);
      };
      const focus = () => { if (!disposed) options.onFocus?.(); };
      const onVariablesChange = event => { if (!disposed&&!options.isolatedDiscovery) options.onVariablesChange?.(event.detail); };
      const controller = {
        resize,
        variablesChanged(detail) {
          if (disposed) return;
          // Dispatch only to the local runtime, without forwarding the event
          // back to the parent and recursively invalidating every pane.
          window.removeEventListener('tns-document-variables-change', onVariablesChange);
          try { window.dispatchEvent(new CustomEvent('tns-document-variables-change', { detail })); }
          finally { if (!disposed) window.addEventListener('tns-document-variables-change', onVariablesChange); }
        },
        getCapture:()=>runtime?.getCapture?.(),
        getRuntimeError:()=>error.textContent||null,
        sendEvent:(name,args=[])=>{
          if(disposed)throw Error('Preview is closed');
          if(name==='charIn')return runtime.charIn(String(args[0]??''));
          if(['mouseDown','mouseMove','mouseUp'].includes(name))return runtime.pointerEvent(name,...args);
          if(!['enterKey','escapeKey','tabKey','arrowUp','arrowDown','arrowLeft','arrowRight','backspaceKey','clearKey'].includes(name))throw Error('Unsupported preview event: '+name);
          return runtime.callEvent('on.'+name);
        },
        captureScreen:()=>{const snapshot=runtime?.captureScreen?.();return snapshot?{...snapshot,thumbnail:canvas.toDataURL('image/png')}:null;},
        pauseCapture:value=>runtime?.pauseCapture?.(value),
        inspectAt:(x,y)=>options.onInspect?.(x,y),
        getScreenText: () => runtime?.getScreenText() || '',
        getBuilderDiagnostics: () => runtime?.getBuilderDiagnostics?.(),
        builderControl: command => runtime?.builderControl?.(command),
        close() {
          if (disposed) return; disposed = true;
          clearInterval(diagnosticTimer); runtime?.close(); observer.disconnect(); logObserver.disconnect();
          window.removeEventListener('tns-document-variables-change', onVariablesChange);
          window.removeEventListener('pagehide', controller.close);
          for (const [name, handler] of handlers) canvas.removeEventListener(name, handler);
          if (active === controller) active = null;
        },
      };
      const event = name => pointer => {
        if (!runtime || disposed || pointer.button > 0) return;
        pointer.preventDefault();
        if (name === 'mouseDown') { canvas.focus(); focus(); if (pointer.isTrusted) canvas.setPointerCapture?.(pointer.pointerId); }
        const box = canvas.getBoundingClientRect();
        const x = (pointer.clientX - box.left) * canvas.width / box.width, y = (pointer.clientY - box.top) * canvas.height / box.height;
        runtime.pointerEvent(name, x, y);
      };
      const handlers = [
        ['keydown', key => {
          if (!runtime || disposed || key.ctrlKey || key.metaKey || key.altKey) return;
          const action = previewKeyboardEventToLua(key);
          if (!action) return;
          key.preventDefault(); key.stopPropagation();
          if (action.event) runtime.callEvent(action.event); else runtime.charIn(action.char);
        }],
        ['paste', paste => { const text = paste.clipboardData?.getData('text/plain'); if (text && runtime && !disposed) { paste.preventDefault(); runtime.charIn(text); } }],
        ['focus', focus],
        ['pointerdown', event('mouseDown')], ['pointermove', event('mouseMove')], ['pointerup', event('mouseUp')],
        ['pointercancel', event('mouseUp')],
      ];
      const observer = new ResizeObserver(resize);
      const logObserver = new MutationObserver(() => {
        // Avoid retaining an unbounded log in an invisible iframe.
        if (log.textContent.length > 16384) log.textContent = log.textContent.slice(-8192);
        const lines = log.textContent.split('\n').filter(line => /^ERROR\b/.test(line));
        if (lines.length) { error.textContent = lines.at(-1); error.hidden = false; }
      });
      logObserver.observe(log, { childList: true, characterData: true, subtree: true });
      for (const [name, handler] of handlers) canvas.addEventListener(name, handler);
      window.addEventListener('pagehide', controller.close, { once: true });
      active = controller;
      try {
        window.TnsTiPreviewFontCalibration?.install(); window.TnsTiPreviewPerformance?.install();
        let code=options.code,capture=options.capture;
        // Attribute original source before CAS adapters prepend their own helpers.
        if(capture){const {instrumentCaptureSource}=await import('../src/lua-visual-builder/capture.js?v=20261128-lua-reconstruction-v55');const prepared=instrumentCaptureSource(code);code=prepared.code;capture={...capture,prepared};}
        runtime = await createLuaJsPreviewRuntime(code, canvas.getContext('2d'), canvas, log, symbols, capture);
        if (disposed) { runtime.close(); return controller; }
        runtime.boot();
        if(options.onDiagnostics)diagnosticTimer=setInterval(()=>{try{const d=runtime.getBuilderDiagnostics?.();if(d){const next=JSON.stringify(d);if(next!==lastDiagnostic){lastDiagnostic=next;options.onDiagnostics(d);}}const runtimeError=error.textContent;if(runtimeError)options.onError?.(runtimeError);}catch(failure){options.onError?.(failure.message);}},120);
        dimensions = `${canvas.width}:${canvas.height}`;
        window.addEventListener('tns-document-variables-change', onVariablesChange);
        observer.observe(document.documentElement);
        return controller;
      } catch (failure) { controller.close(); throw failure; }
    },
    getBuilderDiagnostics() { return active?.getBuilderDiagnostics(); },
    builderControl(command) { return active?.builderControl(command); },
    close() { active?.close(); },
  };
})();
