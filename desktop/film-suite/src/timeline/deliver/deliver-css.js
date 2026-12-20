// Deliver page CSS (theme tokens only; sizes 12 / 11 / 14; controls >= 24 px; radius 0 pictures, 2-4 controls).
import { SEL } from "../view/sel-look.js";
import { PROJECT_OUTPUT_CSS } from "../../project/settings/project-output.js";
const DELIVER_PAGE_CSS = `
.tldp{--tld-ic:14px;--tld-mark:16px;--tld-go:32px;--tld-viewer-min:120px;--tld-bar-h:40px;--tld-meter:6px;--tld-viewer-compact:220px;position:absolute;inset:0;z-index:6;display:grid;grid-template-columns:minmax(260px,300px) minmax(0,1fr) minmax(260px,320px);min-width:0;min-height:0;background:var(--fw-s1);color:var(--fw-t2);font-size:var(--fw-fs,.75rem)}
.tldp-mid>.tlv-note .tlv-htext{white-space:normal;overflow-wrap:anywhere}
.tldp.is-compact{display:flex;flex-direction:column;overflow:auto}
.tldp .tld-h{margin:0;font-size:var(--fw-fs-title,.875rem);font-weight:600;color:var(--fw-t1)}
.tldp .tld-h2{margin:4px 0 0;font-size:var(--fw-fs,.75rem);font-weight:600;color:var(--fw-t1)}
.tldp .tld-lbl{color:var(--fw-t2);white-space:nowrap}
.tldp .tld-val{color:var(--fw-t2);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tldp .tld-path{flex:1 1 auto}
.tldp .fw-btn{min-height:var(--fw-ctl-h-sm,1.5rem)}
.tldp[data-panes=sized]{grid-template-columns:var(--fw-insp-w) minmax(0,1fr) var(--fw-dock-w)}
.tld-set{min-width:0;min-height:0;overflow:hidden;box-sizing:border-box;border-right:1px solid var(--fw-line);background:var(--fw-s2)}
/* Lane w16-dlv (GEM-088, Tafel 4c): the shared inspector frame (fw-ins): title row 36, scrolling body, pinned footer. */
.tld-set>.fw-ins-row>.tld-h{margin:0;font-size:var(--fw-fs,.75rem)}
.tld-body{flex:1 1 auto}
.tld-props{display:flex;flex-direction:column;gap:8px;min-width:0;padding:12px;border-bottom:1px solid var(--fw-line)}
.tld-set .fw-sec-b{padding:4px 12px 12px}
/* The state colours the section icon only (DESIGN.md: state colours dots and icons); the value stays text (AA). */
.tld-set .fw-sec.is-warn .fw-sec-ic{color:var(--fw-warn)}
.tld-set .fw-sec.is-block .fw-sec-ic{color:var(--fw-err)}
.tld-off{display:block;min-width:0;opacity:.6}
.tld-foot{flex-direction:column;flex-wrap:nowrap;align-items:stretch;gap:6px}
.tld-foot>.tld-range{color:var(--fw-t2);font-size:var(--fw-fs-meta,.6875rem)}
.tld-foot>.tld-note{font-size:var(--fw-fs-meta,.6875rem)}
.tld-set .fw-ins-ctl,.tld-inline{display:flex;align-items:center;gap:8px;min-width:0}
.tld-inline>.fw-btn{flex:none}
/* Lane w16-dlv (bench 1600: Location ended 28 px before the other fields): the Location field fills its control like them. */
.tld-set .fw-ins-ctl>.tld-field{flex:1 1 auto;width:100%}
.tld-set .fw-ins-ctl>.fw-select,.tld-set .fw-ins-ctl>.fw-input,.tld-set .fw-ins-ctl>.fw-num,.tld-set .tld-off>.fw-num{flex:1 1 auto;min-width:0;width:100%;max-width:none}
.tld-set .fw-tabs{flex:none;height:var(--fw-ctl-h,1.75rem);border-bottom:1px solid var(--fw-line)}
.tld-tab{display:flex;flex-direction:column;gap:6px;min-width:0}
.tld-files{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px;color:var(--fw-t1)}
.tld-files .tld-val{color:var(--fw-t1)}
.tld-check{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;min-width:0}
.tld-ci{display:flex;align-items:center;gap:6px;min-width:0;min-height:var(--fw-ctl-h-sm,1.5rem);color:var(--fw-t1)}
.tld-ct{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tld-cn{color:var(--fw-t3)} /* w35-ui item 14 (critic run 2 #11): the offline clips' names after the fact, quiet */
.tld-ci.has-act{flex-wrap:wrap;row-gap:2px}
.tld-cc{flex:1 1 calc(100% - 22px);min-width:0;display:flex;flex-direction:column;gap:2px}
.tld-cc .tld-ct{white-space:normal}
.tld-ci.has-act .tld-act{margin-left:16px}
.tld-cs{color:var(--fw-t2);font-size:var(--fw-fs-meta,.6875rem);overflow-wrap:anywhere}
.tld-ci .tld-act{flex:none;gap:4px;font-weight:600;color:var(--fw-t1);border-color:transparent}
.tld-ci .tld-act svg{width:14px;height:var(--tld-ic)}
.tld-mark{flex:none;display:inline-grid;place-items:center;width:16px;height:var(--tld-mark);border-radius:var(--fw-r0,2px);font-weight:700;font-size:var(--fw-fs-meta,.6875rem);line-height:1}
.tld-mark.is-ok{color:var(--fw-ok)}
.tld-mark svg{width:14px;height:var(--tld-ic)}
.tld-mark.is-warn{background:var(--fw-warn);color:var(--fw-on-warn,#111)}
.tld-mark.is-block{background:var(--fw-err);color:var(--fw-on-err,#fff)}
.tld-ci.is-block .tld-ct{color:var(--fw-err);font-weight:600}
.tld-checkbtn{display:flex;align-items:center;gap:6px;width:100%;min-height:var(--fw-ctl-h,1.75rem);padding:0 8px;border:1px solid var(--fw-line-2);border-radius:var(--fw-r1);background:var(--fw-s0);color:var(--fw-t1);font:inherit;cursor:pointer;text-align:left}
.tld-checkbtn svg,.tld-sum svg{margin-left:auto;width:14px;height:var(--tld-ic);flex:none}
.tld-writes{display:flex;flex-direction:column;gap:2px;min-width:0}
/* w17-pcut (CUT-107/115): Writes as a list: a file per row (middle cut), the folder once, cut at its start. */
.tld-wfiles{display:flex;flex-direction:column;gap:2px;min-width:0;margin:0;padding:0;list-style:none}
/* the tail (number, stamp, extension) never shrinks: only the name's head gives way (bench 187 px: ".m…" before). */
.tld-wfile>.tld-mid-b{flex:none}
.tld-into{display:flex;min-width:0;max-width:100%;overflow:hidden;white-space:nowrap;color:var(--fw-t2)}
.tld-into-w{flex:none;white-space:pre}
.tld-into-p{flex:0 1 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;direction:rtl;text-align:left}
.tld-into-p>bdi{direction:ltr;unicode-bidi:isolate}
/* CUT-115: a Name placeholder (the rule's name) that does not fit ends in an ellipsis, never a hard cut. */
.tld-set .tld-props input.fw-input{text-overflow:ellipsis}
/* Lane p9-cut (CUT-106): one alignment for every check row: mark | text in two columns, the mark top-aligned to the
   text's first line, every action (Locate…, Range: picture) on its own line under the text, starting at the text's edge. */
.tld-check>.tld-ci{display:grid;grid-template-columns:16px minmax(0,1fr);column-gap:6px;align-items:start}
.tld-check>.tld-ci>.tld-mark{margin-top:4px}
.tld-check>.tld-ci{row-gap:0}
.tld-check>.tld-ci>.tld-ct,.tld-check>.tld-ci>.tld-cc{padding-top:4px;line-height:var(--fw-lh,1rem)}
.tld-check>.tld-ci>.tld-cc{gap:0}
.tld-check>.tld-ci.has-act .tld-act{margin-left:0}
.tld-check>.tld-ci>.fw-btn{grid-column:2;justify-self:start;padding-left:0;padding-right:0}
/* Lane p9-cut (CUT-107): Writes cuts its names in the middle: the start gives way, the tail (number, stamp, extension) stays. */
.tld-mid{display:flex;min-width:0;max-width:100%;overflow:hidden;white-space:nowrap}
.tld-mid-a{flex:0 1000 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.tld-mid-b{flex:0 1 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.tld-mid-c{flex:0 100000 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.tld-range{color:var(--fw-t1);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* w17-pcut (CUT-120/115): in a narrow settings column the range wraps after its label; the end frame is never cut. */
.tld-foot .tld-range{white-space:normal;overflow-wrap:normal}
.tld-range-t{white-space:nowrap}
.tldp .tld-go{width:100%;flex:none}
/* Lane p9-cut (CUT-105): the disabled primary reads as unavailable: its label sinks toward its fill (contrast below the enabled button's). */
.tldp .tld-go:disabled{background:var(--fw-s2);border-color:var(--fw-line);color:color-mix(in srgb,var(--fw-t3) 45%,var(--fw-s2))}
.tld-note{color:var(--fw-t2)}
.tld-note.is-block{color:var(--fw-err)}
.tld-sum{display:flex;align-items:center;gap:6px;width:100%;min-height:var(--fw-ctl-h,1.75rem);padding:0 8px;border:1px solid var(--fw-line-2);border-radius:var(--fw-r1);background:var(--fw-s0);color:var(--fw-t1);font:inherit;cursor:pointer;text-align:left}
.tldp-mid{position:relative;display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden;background:var(--fw-s1)}
.tldp-cuthead{display:flex;align-items:center;gap:12px;flex:none;height:var(--fw-bar-h,2.25rem);box-sizing:border-box;padding:0 10px;border-bottom:1px solid var(--fw-line)}
.tldp-cutsel{flex:none;width:auto;max-width:180px}
.tldp-cutinfo{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--fw-t2)}
.tldp-viewer{position:relative;flex:1 1 auto;min-height:var(--tld-viewer-min);display:flex;background:var(--fw-s0)}
.tldp-viewer .tlv-monitor{flex:1 1 auto;min-height:0}
.tldp-viewer .tlv-frame,.tldp-viewer .tlp-media{border-radius:0}
.tldp-transport{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px;flex:none;min-height:var(--fw-bar-h,2.25rem);padding:0 10px;border-top:1px solid var(--fw-line)}
.tldp-tbtns{display:flex;gap:2px}
.tldp-tbtns .fw-btn{width:28px;padding:0}
.tldp-now{color:var(--fw-t1);font-variant-numeric:tabular-nums}
.tldp-len{justify-self:end;color:var(--fw-t2);font-variant-numeric:tabular-nums}
.tldp-renderbar{display:flex;align-items:center;gap:8px;flex:none;min-height:var(--tld-bar-h);padding:0 10px;border-top:1px solid var(--fw-line);border-bottom:1px solid var(--fw-line);background:var(--fw-s2);min-width:0;flex-wrap:wrap;row-gap:4px;padding-block:4px;box-sizing:border-box} /* p5e-cut sweep: IN / OUT wrap under the range at narrow mid columns, never past the column */
.tldp-renderbar .fw-seg{flex:none}
.tldp-renderbar .fw-seg button{font-size:var(--fw-fs,.75rem);white-space:nowrap}
.tldp-rangerow{display:flex;align-items:center;gap:8px;flex:none;min-width:0} /* w35-ui item D (GEM-229): Render + one select */
.tldp-rangerow .fw-select{width:auto;min-width:9.5rem}
.tldp-rangeline{margin:0;flex:1 1 100%;color:var(--fw-t2);font-size:var(--fw-fs,.75rem);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis} /* the read-only In · Out · Duration line, quiet */
.tldp-tracks{position:relative;flex:none;min-width:0}
.tldp-shadebox{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.tldp-shade{position:absolute;inset:0}
.tldp-dim{position:absolute;top:0;bottom:0;background:color-mix(in srgb,var(--fw-s0) 72%,transparent)}
.tldp-edge{position:absolute;top:0;bottom:0;width:2px}
.tldp-edge.is-in{background:var(--fw-ok)}
.tldp-edge.is-out{background:var(--fw-warn)}
.tldq{display:flex;flex-direction:column;min-width:0;min-height:0;border-left:1px solid var(--fw-line);background:var(--fw-s2)}
.tldq-head{gap:8px;padding:0 12px}
.tldq-head>.tld-h{margin:0;font-size:var(--fw-fs,.75rem)}
.tldq-count{align-self:center;min-width:0;color:var(--fw-t2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tldq-list{flex:1 1 auto;min-height:0;overflow:auto;margin:0;padding:0 8px;list-style:none;display:flex;flex-direction:column;gap:6px}
.tldq-job{display:flex;flex-direction:column;gap:4px;padding:8px;border:1px solid var(--fw-line);border-radius:var(--fw-r1);background:var(--fw-s1);min-width:0}
.tldq-job[data-state=running]{border-color:var(--fw-line-2)}
.tldq-job[data-mark='1']{${SEL}}
.tldq-top{display:flex;align-items:center;gap:6px;min-width:0}
.tldq-top .fw-btn{flex:none}
.tldq-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--fw-t1);font-weight:600}
/* w20-dlv (CUT-006): Job N, then its format whole on its own line (Resolve's Render Queue card); never cut. */
.tldq:not(.is-compact) .tldq-title{display:flex;flex-direction:column;overflow:visible}
.tldq:not(.is-compact) .tldq-sep{display:none}
.tldq:not(.is-compact) .tldq-fmt{font-size:var(--fw-fs-meta,.6875rem);font-weight:400;color:var(--fw-t2);white-space:nowrap}
.tldq:not(.is-compact) .tldq-top{align-items:flex-start}
.tldq-sub,.tldq-val{color:var(--fw-t2);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tldq-status{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--fw-t1)}
.tldq:not(.is-compact) .tldq-status.is-done{white-space:normal;overflow:visible;overflow-wrap:anywhere} /* w39-p2-detail: the finished row is read whole, never cut ("576 frames rendered and coun…") */
.tldq-status.is-done,.tldq-state.is-done{color:color-mix(in srgb,var(--fw-ok) 70%,var(--fw-t1))} /* AA on light and dark (lane p5e-cut: 3.95 in light) */
.tldq-status.is-failed{color:var(--fw-err)}
.tldq-status.is-cancelled{color:var(--fw-t2)}
/* w22-cut (CUT-006 polish): Missing = files gone (warn, never Done's green); a running card's bar is its bottom edge, so
   every closed card has one height (title block + one status line). */
.tldq-status.is-missing,.tldq-state.is-missing{color:var(--fw-warn)}
.tldq-state.is-missing .tldq-dot{color:var(--fw-warn)}
.tldq:not(.is-compact) .tldq-job{position:relative}
.tldq-line{display:flex;align-items:center;gap:8px;min-width:0}
.tldq-line>.tldq-status{flex:1 1 auto}
.tldq-line>.tlqc-chip,.tldq-line>.fw-btn{flex:none}
.tldq-size{flex:none;color:var(--fw-t2);font-variant-numeric:tabular-nums;white-space:nowrap}
.tldq-rep{flex:none;min-height:var(--fw-ctl-h-sm);padding:0 6px;border:1px solid transparent;border-radius:var(--fw-r1);background:transparent;color:var(--fw-t2);font:inherit;font-variant-numeric:tabular-nums;cursor:pointer}.tldq-rep:hover{background:var(--fw-hover);color:var(--fw-t1)}.tldq-rep[aria-expanded="true"]{background:var(--fw-sel-bg);color:var(--fw-t1)}
.tldq:not(.is-compact) .tldq-line{min-height:var(--fw-ctl-h-sm)}
.tldq-line>.fw-btn{height:var(--fw-ctl-h-sm)}
.tldq-acts{display:flex;flex:none;align-items:center;justify-content:flex-end;gap:6px}
.tldq:not(.is-compact) .tldq-acts{min-width:calc(2 * var(--fw-ctl-h) + 6px)}
.tldq:not(.is-compact) .tldq-job>.tld-bar{position:absolute;left:0;right:0;bottom:0;margin:0}
/* Lane w16-dlv (CUT-070): the state is a dot + word; the dot carries the state colour, the word stays text (AA). */
.tldq-dot{flex:none;color:var(--fw-t3);font-size:var(--fw-fs-meta,.6875rem);line-height:1}
.tldq-dot::before{content:'\\25CF'}
.tldq-state.is-running .tldq-dot{color:var(--fw-t1)}
.tldq-state.is-done .tldq-dot{color:var(--fw-ok)}
.tldq-state.is-failed .tldq-dot{color:var(--fw-err)}
.tldq-warn{color:var(--fw-warn)}
.tldq-files{margin:0;padding:0;list-style:none;color:var(--fw-t2)}
.tldq-state{flex:none;display:inline-flex;align-items:center;gap:6px;margin-left:auto;color:var(--fw-t1);font-variant-numeric:tabular-nums}
.tldp .tld-bar{display:flex;height:var(--tld-meter);border-radius:var(--fw-r0,2px);background:var(--fw-line);overflow:hidden}
/* w39-p2-detail: the fill was invisible on the dark card (11 % read as no bar in the bench); a neutral strong tone, the accent stays on the one primary action. */
.tldp .tld-fill{height:100%;background:var(--ui-text-secondary,var(--fw-t2))}
.tldq-empty{padding:8px 12px;color:var(--fw-t2)}
.tldq-err{padding:0 12px;color:var(--fw-err)}
.tldq-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex:none;min-height:var(--tld-bar-h);padding:0 8px 0 12px;border-top:1px solid var(--fw-line);margin-top:6px}
.tldq-order{color:var(--fw-t2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tldp.is-compact .tldp-mid{flex:none;overflow:visible}
.tldp.is-compact .tldp-mid{display:contents}
.tldp.is-compact .tldp-stick{position:sticky;top:0;z-index:5;display:flex;flex-direction:column;flex:none;background:var(--fw-s1);box-shadow:0 1px 0 var(--fw-line)}
.tldp.is-compact .tldp-viewer{flex:none;height:var(--tld-viewer-compact)}
.tldp.is-compact .tld-set{flex:none;height:auto;overflow:visible;border-right:0;border-top:1px solid var(--fw-line)}
.tldp.is-compact .tldq{flex:none;border-left:0;border-top:1px solid var(--fw-line)}
.tldp.is-compact .tldq-list{overflow:visible;gap:2px}
.tldp.is-compact .tldq-job{flex-direction:row;align-items:center;padding:2px 6px;min-height:var(--fw-ctl-h,1.75rem);border:0;background:transparent}
.tldp.is-compact .tldq-job .tldq-top{flex:1 1 auto}
/* w22-cut (CUT-006 polish): one row height in the compact queue too (a row without a button kept 4 px less) */
.tldp.is-compact .tldq-job{box-sizing:content-box}
.tldp.is-compact .tldq-job .tld-bar{width:64px;flex:none}
.tldp.is-compact .tldp-transport{min-height:var(--tld-go)}
/* raw buttons (summary row, check fold): the theme's field look, never the host's default button fill */
.tldp .tld-sum,.tldp .tld-checkbtn{background:var(--fw-s0)!important;color:var(--fw-t1)!important;border:1px solid var(--fw-line-2)!important;border-radius:var(--fw-r1)!important;height:auto!important;font-size:var(--fw-fs,.75rem)!important}
/* Lane p5e-cut (cut decision 12, board E7-resolve): preset tiles above the tabs; the selected one neutral (look A). */
/* Location: one framed value field; Browse is an icon inside it. */
.tldp .tld-field{gap:0;min-height:var(--fw-ctl-h,1.75rem);padding:0 2px 0 8px;box-sizing:border-box;border:1px solid var(--fw-line-2);border-radius:var(--fw-r1);background:var(--fw-s1,transparent)}
.tldp .tld-browse{display:inline-grid;place-items:center;flex:none;width:var(--fw-ctl-h-sm,1.5rem);height:var(--fw-ctl-h-sm,1.5rem);padding:0;border:0!important;border-radius:var(--fw-r1);background:transparent!important;color:var(--fw-t2)!important;cursor:pointer}
.tldp .tld-browse:hover{background:var(--fw-s3)!important;color:var(--fw-t1)!important}
.tldp .tld-browse:focus-visible{outline:2px solid var(--fw-accent);outline-offset:-2px}
.tldp .tld-browse svg{width:14px;height:var(--tld-ic)}
/* w34-fix item 3 (BCK-226): the Location field with its one-line refusal reason under it. */
.tldp .tld-loc{display:flex;flex-direction:column;flex:1 1 auto;min-width:0;width:100%}
${PROJECT_OUTPUT_CSS}

`

export { DELIVER_PAGE_CSS }
