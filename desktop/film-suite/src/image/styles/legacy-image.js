// Image-area skin; retained without design changes.
const FIM_CSS = `
.fim-host{height:100%;min-height:0;min-width:0;container-type:size;container-name:fim}
/* AA text/edge tokens, computed from --ui-base over the darkest and lightest
   surfaces this module paints (see docs: 66% base >= 5.1:1 on the section
   blocks, >= 6.0:1 on the panel; 42% base edges >= 3.2:1 against fields). */
.fim{--fim-dim:color-mix(in srgb,var(--ui-base,#e9e7e4) 66%,transparent);--fim-edge:color-mix(in srgb,var(--ui-base,#e9e7e4) 42%,transparent);position:relative;display:flex;flex-direction:row;height:100%;min-height:0;min-width:0;font-size:var(--fw-fs,.75rem);line-height:1.45;color:var(--ui-text-secondary)}
.fim *{box-sizing:border-box}
.fim-ctl{position:relative;flex:0 0 340px;width:340px;display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--fw-line);background:var(--fw-row-sel)}
.fim.no-controls .fim-ctl{display:none}
.fim-ctl-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-gutter:stable;padding:10px 12px 14px;display:flex;flex-direction:column;gap:10px;scrollbar-width:thin}
.fim-act{display:flex;align-items:center;gap:8px;min-width:0}
.fim-why{flex:1 1 auto;min-width:0;text-align:right;font-size:var(--fw-fs,.75rem);color:var(--fim-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fim-generate{flex:0 0 auto;display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 16px;border:1px solid var(--ui-accent);border-radius:4px;background:var(--ui-accent);color:#141618;font:inherit;font-size:var(--fw-fs,.75rem);font-weight:600;cursor:pointer;white-space:nowrap;box-shadow:0 1px 0 #0006}
.fim-generate:hover:not(:disabled){filter:brightness(1.08)}
.fim-generate:focus-visible{outline:2px solid var(--ui-accent);outline-offset:2px}
.fim-generate:disabled{background:var(--fw-track);border-color:var(--fim-edge);border-style:dashed;color:var(--fim-dim);box-shadow:none;cursor:not-allowed}
.fim-kbd{font-size:var(--fw-fs,.75rem);font-weight:500;opacity:.75;padding-left:8px;border-left:1px solid currentColor}
.fim-issue{font-size:var(--fw-fs,.75rem);color:var(--ui-red,#e75e78);overflow-wrap:anywhere}
.fim-issue.is-waiting{color:var(--ui-text-secondary)}
.fim-saved-jobs{flex:none;padding:4px 12px}
.fim-label{margin:0;font-size:var(--fw-fs,.75rem);font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:var(--fim-dim);white-space:nowrap}
.fim-hint{font-size:var(--fw-fs,.75rem);color:var(--fim-dim);min-width:0;overflow:hidden;text-overflow:ellipsis}
.fim-row{display:flex;align-items:center;gap:6px;min-width:0}
.fim-grow{flex:1 1 auto;min-width:0}
.fim-count{font-size:var(--fw-fs,.75rem);color:var(--fim-dim);font-variant-numeric:tabular-nums;white-space:nowrap}
.fim-prompt{display:flex;flex-direction:column;gap:5px;min-width:0}
.fim-pwrap{position:relative;border:1px solid var(--fim-edge);border-radius:4px;background:var(--fw-track)}
.fim-pwrap:focus-within{border-color:var(--ui-accent)}
.fim-pwrap textarea{display:block;width:100%;min-height:62px;border:0;background:transparent;resize:none;padding:8px 10px;color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);line-height:1.5;outline:none}
.fim-pwrap.is-clipped::after{content:'';position:absolute;left:1px;right:1px;bottom:1px;height:26px;border-radius:0 0 4px 4px;background:linear-gradient(transparent,var(--fw-track));pointer-events:none}
.fim-link{flex:0 0 auto;align-self:center;border:0;background:transparent;padding:0;color:var(--ui-text-secondary);font:inherit;font-size:var(--fw-fs,.75rem);text-decoration:underline;text-underline-offset:2px;cursor:pointer}
.fim-blk{border:1px solid var(--fw-line);border-radius:4px;background:var(--fw-row-sel,var(--ui-bg-chrome));min-width:0}
.fim-blk-h{display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:0 10px;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.fim-blk-sum{flex:1 1 auto;min-width:0;text-align:right;font-size:var(--fw-fs,.75rem);color:var(--fim-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fim-chev{color:var(--fim-dim);font-size:var(--fw-fs,.75rem);transition:transform .15s;display:inline-block}
.fim-blk.is-collapsed .fim-chev{transform:rotate(-90deg)}
.fim-blk-b{display:flex;flex-direction:column;gap:9px;padding:2px 10px 10px;min-width:0}
.fim-blk-b .iwb-axis{padding-top:6px}
.fim-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 10px}
.fim-field{display:flex;flex-direction:column;gap:3px;min-width:0;color:var(--fim-dim);font-size:var(--fw-fs,.75rem)}
.fim-field input,.fim-field select{width:100%;min-width:0;height:26px;border:1px solid var(--fim-edge);border-radius:3px;background:var(--fw-track);color:var(--ui-text-primary);padding:3px 6px;font:inherit;font-size:var(--fw-fs,.75rem);font-variant-numeric:tabular-nums}
.fim-field input[aria-invalid=true]{border-color:var(--ui-red,#e75e78)}
.fim-seed{display:flex;gap:4px;min-width:0}
.fim-seed input{flex:1 1 auto}
.fim-fixed{display:flex;align-items:center;height:26px;color:var(--ui-text-secondary);font-size:var(--fw-fs,.75rem);white-space:nowrap}
.fim-seg{display:inline-flex;align-self:flex-start;gap:2px;padding:2px;border-radius:3px;background:var(--fw-track);flex:0 0 auto}
.fim-seg button{border:0;background:transparent;color:var(--fim-dim);padding:2px 10px;border-radius:3px;font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;white-space:nowrap}
.fim-seg button[aria-pressed=true]{background:var(--fw-sel-bg);color:var(--ui-text-primary);box-shadow:var(--fw-sel-shadow)}
.fim-lora{display:grid;grid-template-columns:minmax(0,1fr) minmax(60px,110px) 64px;align-items:end;gap:8px}
.fim-lora .fim-hint{grid-column:1/-1}
.fim-lora-name{align-self:center;color:var(--ui-text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fim-lora input[type=range]:not(.fw-slider){width:100%;accent-color:var(--ui-accent);align-self:center}
.fim-btn{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 9px;border:1px solid var(--fim-edge);border-radius:3px;background:var(--fw-track);color:var(--ui-text-secondary);font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;white-space:nowrap}
.fim-btn:hover:not(:disabled){color:var(--ui-text-primary);border-color:var(--fw-line-strong)}
.fim-btn:disabled{opacity:.5;cursor:default}
.fim-btn:focus-visible,.fim-keep:focus-visible,.fim-blk-h:focus-visible,.fim-seg button:focus-visible{outline:2px solid var(--ui-accent);outline-offset:1px}
.fim-btn.is-ghost{background:transparent;border-color:transparent}
.fim-btn.is-icon{width:26px;height:26px;padding:0;justify-content:center}
.fim-stagecol{flex:1 1 auto;min-width:0;min-height:0;display:flex;flex-direction:column;container-type:inline-size}
.fim-toolbar{flex:0 0 auto;display:flex;align-items:center;gap:8px;min-height:38px;padding:5px 12px;min-width:0}
.fim-toolbar .iwb-agent{max-width:46%}
.fim-stage{position:relative;flex:1 1 auto;min-height:0;min-width:0;padding:0 12px;container-type:size;overflow:hidden}
.fim-stage-in{display:flex;gap:16px;align-items:flex-start;height:100%;min-width:0}
/* The result gets its own column so the square centres with equal gutters
   whatever sits beside it. */
.fim-rcol{flex:1 1 auto;min-width:0;height:100%;display:flex;justify-content:center;align-items:flex-start;container-type:size}
.fim-rbox{position:relative;flex:0 0 auto;width:min(100cqh,100cqw);aspect-ratio:1;border-radius:0;overflow:hidden;background:#0a0a0b;border:1px solid var(--fw-line);display:flex;align-items:center;justify-content:center}
.fim-rbox img{width:100%;height:100%;object-fit:contain;display:block}
.fim-rbox.is-running{border-color:var(--ui-accent)}
.fim.is-empty .fim-rbox{border-style:dashed;border-color:var(--fw-line-strong);background:transparent}
.fim-rbox-empty{padding:16px;text-align:center;color:var(--fim-dim);font-size:var(--fw-fs,.75rem)}
.fim-wait{display:inline-flex;flex-direction:column;align-items:center;gap:8px;color:var(--ui-text-secondary);font-variant-numeric:tabular-nums}
.fim-wait>:first-child{font-size:20px;color:var(--ui-accent)}
.fim-fail{color:var(--ui-red,#e75e78)}
.fim-pill{position:absolute;left:6px;bottom:6px;max-width:calc(100% - 12px);padding:1px 6px;border-radius:3px;background:#000b;color:var(--ui-text-primary);font-size:var(--fw-fs,.75rem);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fim-star{position:absolute;top:5px;right:5px;display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 5px;border-radius:2px;background:#000000cc;color:var(--ui-accent);font-size:var(--fw-fs,.75rem);font-weight:600;line-height:1}
.fim-takes{flex:0 0 clamp(220px,24cqw,340px);width:clamp(220px,24cqw,340px);max-height:100%;display:flex;flex-direction:column;gap:6px;min-height:0}
.fim-takes-l{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;width:100%;overflow-y:auto;min-height:0;align-content:start;padding-right:2px;scrollbar-width:thin}
.fim-span{grid-column:1/-1;margin-top:2px}
.fim-span.is-split{margin-top:8px;padding-top:10px;border-top:1px solid var(--fw-line-strong)}
.fim-take{position:relative;width:100%;aspect-ratio:1;padding:0;border:1px solid var(--fw-line);border-radius:0;overflow:hidden;background:#0a0a0b;cursor:pointer}
.fim-take:hover{border-color:var(--fw-line-strong)}
.fim-take img{width:100%;height:100%;object-fit:cover;display:block}
.fim-take-empty{display:flex;align-items:center;justify-content:center;height:100%;font-size:var(--fw-fs,.75rem);color:var(--fim-dim)}
.fim-take:focus-visible{outline:2px solid var(--ui-accent);outline-offset:1px}
.fim-take-wrap{display:flex;flex-direction:column;gap:3px;min-width:0}
.fim-take-frame{min-height:24px;padding:2px 6px;line-height:1.25;border:1px solid var(--fim-edge);border-radius:0;background:var(--fw-track);color:var(--ui-text-secondary);font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;white-space:normal;text-align:center}
.fim-take-frame:hover:not(:disabled){border-color:var(--fw-line-strong);color:var(--ui-text-primary)}
.fim-take-frame:disabled{opacity:.55;cursor:default}
.fim-take-frame:focus-visible{outline:2px solid var(--ui-accent);outline-offset:1px}
.fim-frame-issue{flex-basis:100%;margin:2px 0 0;color:var(--ui-red,#e75e78);font-size:var(--fw-fs,.75rem)}
.fim-stage-in.is-compare{align-items:flex-start;justify-content:center}
.fim-cmp{display:flex;flex-direction:column;gap:4px;min-width:0}
.fim-cmp .fim-rbox{width:min(100cqh - 24px,(100cqw - 12px) / 2)}
.fim-cmp-cap{font-size:var(--fw-fs,.75rem);color:var(--fim-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:min(100cqh - 24px,(100cqw - 12px) / 2)}
.fim-vary{height:100%;overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;padding-bottom:10px}
.fim-vary[hidden]{display:none}
.fim-vary .iwb-vary{border:0;padding:0;background:transparent}
.fim-vary .iwb-grid{max-width:calc((100cqh - 190px) * var(--cols,2));margin:0 auto;width:100%}
.fim-caption{position:relative;flex:0 0 auto;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;min-width:0}
/* With takes beside the result, the actions stay under the result column:
   the rail's own width (same clamp as .fim-takes, on the stage width) plus
   its gap is kept free. */
.fim.has-takes .fim-caption{padding-right:calc(12px + 16px + clamp(220px,(100cqw - 24px) * .24,340px))}
.fim-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.fim-seg-item{display:inline-flex}
.fim-seg button:disabled{opacity:.5;cursor:not-allowed}
.fim-sum{flex:1 1 220px;min-width:0;font-size:var(--fw-fs,.75rem);color:var(--fim-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
/* Model header: family · preset · model file, health, preset chips. */
.fim-model{display:flex;flex-direction:column;gap:6px;min-width:0;padding:0 0 10px;border-bottom:1px solid var(--fw-line);font-size:var(--fw-fs,.75rem)}
.fim-model-top{display:flex;align-items:center;min-width:0;color:var(--ui-text-primary)}
.fim-model-fam{flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:0 8px;margin-left:-8px;border:1px solid transparent;border-radius:4px;background:transparent;color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs-title,.875rem);font-weight:600;cursor:pointer;white-space:nowrap}
.fim-model-fam:hover,.fim-model-fam[aria-expanded=true]{border-color:var(--fim-edge);background:var(--fw-track)}
.fim-model-line{flex:1 1 auto;min-width:0;font-size:var(--fw-fs,.75rem);color:var(--ui-text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fim-model-health{margin:0;min-width:0;font-size:var(--fw-fs,.75rem);color:var(--ui-red,#e75e78);white-space:normal;overflow-wrap:anywhere}
.fim-model-dot{flex:0 0 auto;position:relative;width:24px;height:24px;margin:0 2px;padding:0;border:0;border-radius:4px;background:transparent;cursor:default}
.fim-model-dot::after{content:'';position:absolute;left:8px;top:8px;width:8px;height:8px;border-radius:50%;background:transparent}
.fim-model-dot[data-state=unchecked]::after,.fim-model-dot[data-state=unknown]::after{background:var(--fw-warn,#c08532)}
.fim-model-dot[data-state=unreachable]::after,.fim-model-dot[data-state=blocked]::after{background:var(--fw-warn,#c08532)}
.fim-model-dot[data-state=missing]::after{background:var(--ui-red,#e75e78)}
.fim-model-dot[data-state=loading]::after{border:1px solid var(--fim-dim)}
button.fim-model-dot{cursor:pointer}
.fim-model-dot>span{position:absolute;inset:0}
button.fim-model-dot:hover{background:var(--fw-track)}
.fim-model-glyph{flex:0 0 auto;width:14px;text-align:center}
.fim-model-presets{display:flex;align-items:center;gap:8px;min-width:0}
.fim-model-k{flex:0 0 auto;font-size:var(--fw-fs,.75rem);color:var(--fim-dim)}
.fim-model-chips{display:inline-flex;gap:4px}
.fim-model-chip{min-height:28px;padding:0 12px;border:1px solid var(--fim-edge);border-radius:3px;background:transparent;color:var(--ui-text-secondary);font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;white-space:nowrap}
.fim-model-chip[aria-pressed=true]{background:var(--fw-sel-bg);box-shadow:var(--fw-sel-shadow);color:var(--ui-text-primary)}
.fim-model-chip[aria-pressed=true]::before{content:none}
.fim-model-link{flex:0 0 auto;display:inline-flex;align-items:center;gap:4px;min-height:28px;padding:0 4px;border:0;background:transparent;color:var(--ui-text-secondary);font:inherit;font-size:var(--fw-fs,.75rem);text-decoration:underline;text-underline-offset:2px;cursor:pointer;white-space:nowrap}
.fim-model-fam:focus-visible,.fim-model-chip:focus-visible,.fim-model-link:focus-visible,.fim-model-opt:focus-visible{outline:2px solid var(--ui-accent);outline-offset:1px}
.fim-model-panel{display:flex;flex-direction:column;gap:6px;min-width:0;padding:8px;border:1px solid var(--fw-line-strong);border-radius:4px;background:var(--fw-track)}
.fim-model-opt{display:flex;flex-direction:column;align-items:stretch;gap:2px;min-height:32px;padding:6px 8px;border:1px solid transparent;border-radius:4px;background:transparent;color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);text-align:left;cursor:pointer;min-width:0}
.fim-model-opt[aria-pressed=true]{background:var(--fw-sel-bg);box-shadow:var(--fw-sel-shadow)}
.fim-model-opt:disabled{cursor:not-allowed}
.fim-model-opt:disabled b{color:var(--ui-text-secondary)}
.fim-model-opt-h{display:flex;align-items:baseline;gap:8px;min-width:0}
.fim-model-opt-h b{flex:0 0 auto;font-weight:600}
.fim-model-opt-v{flex:1 1 auto;min-width:0;font-size:var(--fw-fs,.75rem);color:var(--fim-dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fim-model-opt-r,.fim-model-opt-f{min-width:0;padding-left:20px;font-size:var(--fw-fs,.75rem);color:var(--fim-dim);overflow-wrap:anywhere}
.fim-model-opt:disabled{border-style:dashed;border-color:var(--fw-line)}
.fim-model-opt:disabled b{font-weight:500}
.fim-model-tag{flex:0 0 auto;margin-left:auto;padding:0 6px;border:1px solid var(--fim-edge);border-radius:3px;font-size:var(--fw-fs,.75rem);color:var(--fim-dim)}
.fim-model-opt-f.is-missing{color:var(--ui-red,#e75e78)}
.fim-model-role{display:flex;flex-direction:column;gap:2px;min-width:0}
.fim-model-file{display:flex;align-items:center;gap:6px;min-width:0;font-size:var(--fw-fs,.75rem);color:var(--ui-text-primary)}
.fim-model-file[data-present=false]{color:var(--ui-red,#e75e78)}
.fim-model-fname{flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fim-model-fstate{flex:0 0 auto;font-size:var(--fw-fs,.75rem);color:var(--fim-dim)}
.fim-model-file[data-present=false] .fim-model-fstate{color:inherit}
.fim-model-note{margin:0;font-size:var(--fw-fs,.75rem);color:var(--fim-dim)}
.fim-model .fim-chev{font-size:var(--fw-fs,.75rem)}
.fim-sum b{color:var(--ui-text-primary);font-weight:500}
.fim-keep{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 10px;border:1px solid var(--fim-edge);border-radius:3px;background:transparent;color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;white-space:nowrap}
.fim-keep:disabled,.fim-keep.fw-b:disabled,.fim-keep[aria-disabled=true]{opacity:.4!important;cursor:default}
.fim-keep.is-kept{background:var(--fw-sel-bg);box-shadow:var(--fw-sel-shadow);cursor:default}
.fim-keep.is-kept span{color:var(--ui-text-primary)}
.fim-keep.is-small{height:20px;padding:0 7px;font-size:var(--fw-fs,.75rem)}
/* Vary on the page: same AA tokens; the cell holding the current value is
   outlined like its chip. */
.fim .iwb-label,.fim .iwb-hint,.fim .iwb-note,.fim .iwb-frozen,.fim .iwb-frozen b,.fim .iwb-cell-state{color:var(--fim-dim)}
.fim .iwb-note.is-accent{color:var(--ui-accent)}
.fim .iwb-note,.fim .iwb-frozen,.fim .iwb-cell-state,.fim .iwb-hint{font-size:var(--fw-fs,.75rem)}
.fim .iwb-vary-values,.fim .iwb-vary-row select{border-color:var(--fim-edge)}
.fim .iwb-run.is-again{border:1px solid var(--fim-edge)}
.fim .iwb-cell-foot{flex-wrap:wrap;row-gap:3px}
.fim .iwb-cell-label{flex:0 0 auto;max-width:100%}
.fim.is-empty .fim-stage{padding-bottom:12px}
.fim-pop{position:absolute;z-index:30;right:12px;bottom:calc(100% + 4px);width:320px;max-width:calc(100% - 24px);padding:10px 12px;border:1px solid var(--fw-line-strong);border-radius:4px;background:var(--ui-bg-elevated,#26292c);box-shadow:0 12px 32px #0009;display:flex;flex-direction:column;gap:8px}
.fim-pop-h{display:flex;align-items:center;justify-content:space-between}
.fim-x{border:0;background:transparent;color:var(--fim-dim);cursor:pointer;font-size:var(--fw-fs,.75rem)}
.fim-kv{display:grid;grid-template-columns:auto minmax(0,1fr);gap:3px 12px;margin:0;font-size:var(--fw-fs,.75rem)}
.fim-kv dt{color:var(--fim-dim)}
.fim-kv dd{margin:0;color:var(--ui-text-primary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.fim-pop-prompt{margin:0;max-height:120px;overflow-y:auto;font-size:var(--fw-fs,.75rem);color:var(--ui-text-secondary);border-left:2px solid var(--fw-line-strong);padding-left:8px;white-space:pre-wrap;overflow-wrap:anywhere}
/* Narrow (split pane beside the chat, sized by the CONTAINER): the picture
   first. The stage takes the remaining height (the empty state is a real
   picture area of the same size, never a thin band); the controls sit below
   in a short column that scrolls on its own, prompt and Generate on top, so
   no empty band is left. Takes and compare are wide-only. */
@container fim (max-width: 899px){
  .fim{flex-direction:column}
  .fim .fim-ctl,.fim.no-controls .fim-ctl{order:2;display:flex;flex:1 1 auto;width:auto;border-right:0;border-top:1px solid var(--fw-line)}
  .fim-stagecol{order:1;flex:0 0 auto}
  .fim-ctl-toggle{display:none}
  .fim-stage{flex:0 0 auto;height:min(100cqw - 24px,40cqh);container-type:size}
  .fim[data-image-workbench] .fim-ctl{flex:0 0 auto;height:clamp(128px,23cqh,250px)}
  .fim[data-image-workbench] .fim-stagecol{flex:1 1 auto;min-height:0}
  .fim[data-image-workbench] .fim-ctl-scroll{padding:6px 12px 8px;gap:8px}
  .fim[data-image-workbench] .fim-ctl-scroll > .fim-prompt{order:-1;gap:4px}
  .fim[data-image-workbench] .fim-pwrap textarea{min-height:0;padding:5px 10px}
  .fim[data-image-workbench] .fim-pwrap .fw-pmark{padding:5px 10px}
  /* Two lines at rest (the box scrolls); Expand opens the full prompt. */
  .fim[data-image-workbench] .fim-pwrap:not(.is-open) textarea{max-height:50px;overflow-y:auto!important}
  .fim[data-image-workbench] .fim-toolbar{min-height:32px;padding:2px 12px}
  .fim[data-image-workbench] .fim-stage{flex:1 1 auto;height:auto;min-height:0}
  .fim.is-vary .fim-stage{height:auto}
  .fim.is-vary .fim-vary .iwb-grid{max-width:none}
  .fim-takes{display:none}
  .fim.is-empty:not(.is-vary) .fim-rbox{width:100%;height:100%;aspect-ratio:auto;border-style:dashed}
  .fim.is-empty:not(.is-vary) .fim-rbox-empty{padding:12px 16px;font-size:var(--fw-fs,.75rem)}
  .fim-caption{padding:4px 12px;row-gap:4px}
  .fim-sum{flex-basis:100%}
  .fim[data-image-workbench] .fim-sum{flex:1 1 0;min-width:96px}
  .fim.has-takes .fim-caption{padding-right:12px}
  .fim-toolbar .iwb-agent{max-width:60%}
}
`
export { FIM_CSS };
