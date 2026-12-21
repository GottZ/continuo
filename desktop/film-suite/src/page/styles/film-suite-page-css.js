// Migrated declarations: original text and comments preserved.
import { FW_SPIN_CSS, FW_NEUTRAL } from "../../shared/ui/styles/workstation.js";
import { EMPTY_WELL_CSS } from "../../shared/ui/components/empty-well.js";



const FILM_SUITE_PAGE_CSS = FW_SPIN_CSS + `
/* w12-look2: the neutral tiers on :root (surfaces outside a token scope, portals) and the utility classes the
   renderer uses with them (Hermes' compiled stylesheet only carries the classes Hermes itself uses). */
:root{${FW_NEUTRAL}}
.bg-\\(--fw-line\\){background-color:var(--fw-line)}
.bg-\\(--fw-row-sel\\){background-color:var(--fw-row-sel)}
.bg-\\(--fw-track\\){background-color:var(--fw-track)}
.border-\\(--fw-line\\){border-color:var(--fw-line)}
.border-\\(--fw-line-strong\\){border-color:var(--fw-line-strong)}
.focus-visible\\:outline-\\(--fw-line-strong\\):focus-visible{outline-color:var(--fw-line-strong)}
.hover\\:bg-\\(--fw-row-sel\\):hover{background-color:var(--fw-row-sel)}
.hover\\:border-\\(--fw-line-strong\\):hover{border-color:var(--fw-line-strong)}
.fsp{--fsp-dim:color-mix(in srgb,var(--ui-base,#e9e7e4) 66%,transparent);display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;overflow:hidden;font-size:var(--fw-fs,.75rem);line-height:1.45;color:var(--ui-text-secondary)}
.fsp *{box-sizing:border-box}
.fsp{position:relative}
.fsp-m-tile.is-job{cursor:default;gap:3px}
/* Your folders: the approved folder list, its remove confirmation and log. */
.fsp-m-folders{display:flex;flex-direction:column;gap:6px;padding:0 12px 8px;min-width:0;flex:0 0 auto}
.fsp-m-fl{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px;min-width:0}
.fsp-m-fold{display:inline-flex;align-items:center;gap:6px;max-width:100%;min-width:0;height:28px;padding:0 2px 0 9px;border:1px solid var(--fw-line-strong);border-radius:4px;background:var(--fw-track);color:var(--ui-text-primary);font-size:var(--fw-fs,.75rem)}
.fsp-m-fold-i{flex:0 0 auto;color:var(--fsp-m-fg2);display:block}
.fsp-m-fold-n{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fsp-m-fold-x{flex:0 0 auto;display:inline-flex;align-items:center;gap:5px;min-width:24px;height:24px;padding:0 6px;border:0;border-radius:3px;background:transparent;color:var(--fsp-m-fg2);font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;white-space:nowrap}
.fsp-m-fold-xt{display:none}
.fsp-m-fold-x:hover .fsp-m-fold-xt,.fsp-m-fold-x:focus-visible .fsp-m-fold-xt,.fsp-m-fold-x[aria-expanded=true] .fsp-m-fold-xt{display:inline}
.fsp-m-fold-x:hover,.fsp-m-fold-x:focus-visible,.fsp-m-fold-x[aria-expanded=true]{color:#f2a3b2;background:color-mix(in srgb,var(--ui-red) 14%,transparent)}
.fsp-m-fold-x:focus-visible{outline:2px solid var(--ui-accent);outline-offset:1px}
.fsp-m-fold-confirm{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;padding:6px 10px;border:1px solid color-mix(in srgb,var(--ui-red) 55%,transparent);border-radius:4px;font-size:var(--fw-fs,.75rem);color:var(--ui-text-primary)}
.fsp-m-btn.is-danger{background:transparent;border-color:var(--ui-red);color:var(--ui-red);font-weight:600}
.fsp-m-btn.is-danger:hover:not(:disabled){background:color-mix(in srgb,var(--ui-red) 14%,transparent)}
.fsp-m-fold-log{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fsp-m-fold-tag{flex:0 0 auto;padding:0 6px;height:20px;line-height:18px;border:1px solid var(--fw-line-strong);border-radius:10px;color:var(--ui-text-primary);font-size:var(--fw-fs,.75rem);font-weight:600}
.fsp-m-fold-more{display:inline-flex;align-items:center}
.fsp-m-ask{margin:0 12px 8px}
.fsp-m-fcol{flex:1 1 auto;min-width:0;min-height:0;display:flex;flex-direction:column}
.fsp-m-fhead{flex:0 0 auto;display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;padding:4px 14px 8px;font-size:var(--fw-fs,.75rem);color:var(--ui-text-primary)}
.fsp-m-morecell{display:flex;align-items:center;justify-content:center;min-height:80px}
.fsp-m-vidph{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:linear-gradient(160deg,#1c1f22,#0d0e10);color:var(--ui-text-secondary);font-size:28px}
.fsp-m-frame .fsp-thumb-empty{font-size:var(--fw-fs,.75rem)}
.fsp-m-fpath{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fsp-media.is-narrow .fsp-m-folders{padding:0 10px 6px}
.fsp-m-top .fsp-m-btn,.fsp-m-actions .fsp-m-btn,.fsp-m-folders .fsp-m-btn{font-size:var(--fw-fs,.75rem)}
.fsp .fsp-m-back{min-height:var(--fw-ctl-h-sm,1.5rem)}
.fsp-m-tile.is-job .fsp-m-frame{background:var(--fw-track)}
.fsp-m-tile.is-queued .fsp-m-frame{outline:1px dashed var(--fw-line-strong)}
.fsp-m-tile.is-running .fsp-m-frame{outline:1px solid var(--ui-text-secondary)}
.fsp-m-tile.is-failed .fsp-m-frame{outline:1px solid var(--ui-red)}
.fsp-m-jobglyph{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:34px;line-height:1;color:var(--ui-text-secondary)}
/* w12-o-frame M-161: the running tile's spinner in the library follows the Hermes text tier (accent = the one primary + focus only). */
.fsp-m-jobglyph .fw-spin{color:inherit}
.fsp-m-jobglyph[data-glyph=clock]{color:var(--ui-text-secondary)}
.fsp-m-jobglyph[data-glyph=failed]{color:var(--ui-red)}
.fsp-m-sub.is-failed{color:var(--ui-red)}
.fsp-fail-details{font-size:var(--fw-fs,.75rem);color:var(--ui-text-secondary);padding:0 2px}
.fsp-fail-details summary{cursor:pointer;min-height:24px;display:inline-flex;align-items:center}
.fsp-job-file{display:block;padding:0 2px;color:var(--ui-text-secondary);overflow-wrap:anywhere}
.fsp-m-plain{display:block;padding:0 2px;font-size:var(--fw-fs,.75rem);line-height:1.4;color:var(--ui-red)}
.fsp-m-why{display:block;padding:0 2px;font-size:var(--fw-fs,.75rem);line-height:1.4;color:var(--ui-red);overflow-wrap:anywhere;max-height:4.2em;overflow:hidden}
.fsp-m-jobact{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:2px 2px 0}
.fsp-lb{position:absolute;inset:0;z-index:60;display:flex;flex-direction:column;background:var(--ui-bg-chrome,#15171a);color:var(--ui-text-secondary);outline:none;font-size:var(--fw-fs,.75rem)}
.fsp-lb-top{flex:0 0 auto;display:flex;align-items:center;gap:10px;padding:8px 14px;border-bottom:1px solid var(--fw-line)}
.fsp-lb-count{font-variant-numeric:tabular-nums;color:var(--ui-text-secondary)}
.fsp-lb-title{flex:1 1 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--ui-text-primary);font-size:var(--fw-fs-title,.875rem)}
.fsp-lb-body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
.fsp.is-wide .fsp-lb-body{flex-direction:row}
.fsp-lb-stagewrap{flex:1 1 auto;min-width:0;min-height:0;display:flex;align-items:stretch}
.fsp-lb-stage{flex:1 1 auto;min-width:0;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:8px}
.fsp-lb-stage.is-actual{overflow:auto;align-items:flex-start;justify-content:flex-start}
.fsp-lb-img.is-fit{max-width:100%;max-height:100%;object-fit:contain;display:block}
.fsp-lb-img.is-actual{max-width:none;max-height:none;width:auto;height:auto;display:block}
.fsp-lb .fsp-lb-play.fim{display:block;height:auto;flex:none;width:min(100%,calc((100vh - 220px) * var(--fsh-ar)),1400px)}
.fsp-lb-nav{flex:0 0 48px;min-width:48px;min-height:48px;border:0;background:transparent;color:var(--ui-text-primary);font-size:var(--fw-fs-title,.875rem);line-height:1;cursor:pointer}
.fsp-lb-nav:hover:not(:disabled){background:var(--fw-track)}
.fsp-lb-nav:disabled{opacity:.4;cursor:default}
.fsp-lb-nav:focus-visible,.fsp-lb .fsp-m-btn:focus-visible{outline:2px solid var(--ui-accent);outline-offset:-2px}
.fsp-lb-info{flex:0 0 auto;display:flex;flex-direction:column;gap:6px;padding:10px 14px;overflow-y:auto;border-top:1px solid var(--fw-line);max-height:40%}
.fsp.is-wide .fsp-lb-info{flex:0 0 340px;max-height:none;border-top:0;border-left:1px solid var(--fw-line)}
.fsp-lb .fsp-m-btn{font-size:var(--fw-fs,.75rem)}
/* w15-shell MED-051: the large view's actions are ghost icon buttons (DESIGN.md Controls: .fw-btn-icon, borderless, square,
   tooltip). The lightbox is outside a .fw scope, so the block's look is scoped here on the same tokens. */
.fsp-lb{--fw-ctl-h:28px}
.fsp-lb .fsp-lb-act{flex:none;height:var(--fw-ctl-h);width:var(--fw-ctl-h);display:inline-flex;align-items:center;justify-content:center;padding:0;border:1px solid transparent;border-radius:var(--fw-r1,3px);background:transparent;color:var(--ui-text-secondary);font:inherit;cursor:pointer}
.fsp-lb .fsp-lb-act:hover:not(:disabled){background:var(--fw-hover);color:var(--ui-text-primary)}
.fsp-lb .fsp-lb-act[aria-pressed=true],.fsp-lb .fsp-lb-act.is-kept{background:var(--fw-press);color:var(--ui-text-primary)}
.fsp-lb .fsp-lb-act:disabled{cursor:not-allowed;color:var(--ui-text-tertiary)}
.fsp-lb .fsp-lb-act:focus-visible{outline:2px solid var(--ui-accent);outline-offset:-2px}
.fsp-lb .fsp-lb-act .fw-ic{width:16px;height:16px;flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.fsp-lb .fsp-lb-act .fw-ic.is-filled{fill:currentColor}
.fsp-lb .fw-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.fsp-lb .fsp-m-dlabel{font-size:var(--fw-fs,.75rem);letter-spacing:.09em;text-transform:uppercase;color:var(--fsp-dim)}
.fsp-lb .fsp-m-prompt{margin:0;font-size:var(--fw-fs,.75rem);line-height:1.5;color:var(--ui-text-primary);white-space:pre-wrap;overflow-wrap:anywhere}
.fsp-lb .fsp-m-kv{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;margin:0}
.fsp-lb .fsp-m-kv dt{color:var(--fsp-dim)}
.fsp-lb .fsp-m-kv dd{margin:0;color:var(--ui-text-primary)}
.fsp-lb .fsp-m-actions{display:flex;flex-wrap:wrap;gap:6px}
.fsp-lb .fsp-m-hint{margin:0;font-size:var(--fw-fs,.75rem);color:var(--ui-text-secondary)}
.fsp-lb .fsp-m-poster{position:relative;display:flex;flex-direction:column;align-items:center;gap:8px}
.fsp-lb .fsp-m-poster img{max-width:100%;max-height:60vh;object-fit:contain}
/* lane w10-shared: pictures square in the lightbox (its player too). */
.fsp-lb img,.fsp-lb video,.fsp-lb canvas,.fsp-lb .fsh-player,.fsp-lb .fsh-player *{border-radius:0}
/* Start screen: alone in the page before a decision; over the hidden work
   area while switching project. */
.fsp-work{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;min-width:0}
.fsp-work[hidden]{display:none}
.fsp-project-text{display:inline-flex;align-items:center;gap:4px;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
/* Text sizes of the host's small buttons (11-12 px) are below the floor: the page sets its own. */
.fsp .fsp-jobs button{font-size:var(--fw-fs,.75rem)}
.fsp-spacer{flex:1 1 auto;min-width:0}
/* The failed count opens the Jobs panel that names the failure: it reads as
   a link. */
/* Quiet jobs (R1): running is neutral; failed is a small red dot beside its count. */
.fsp-failed{display:inline-flex;align-items:center;gap:5px;color:var(--ui-text-primary);font-weight:600}
.fsp-failed-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--ui-red,#e75e78);flex:none}
/* G1: the Media column sits left of the page slots (media/column/media-column.js). */
.fsp-row{position:relative;display:flex;flex:1 1 auto;min-height:0;min-width:0}
.fsp-colwrap{display:flex;min-height:0}
.fsp-colwrap[hidden]{display:none}
.fsp.is-drawer-col .fsp-colwrap{display:contents}
.fsp-module{position:relative;flex:1 1 auto;min-height:0;min-width:0}
/* Each page slot is its own stacking context: a page's inner layers (Shoot's keyframe cards at z-index 3) never rise over
   the library slot lying above it (w36-media). */
.fsp-slot{position:absolute;inset:0;display:flex;flex-direction:column;min-height:0;min-width:0;overflow:hidden;isolation:isolate}
.fsp-slot[hidden]{display:none}
.fsp-label{font-size:var(--fw-fs,.75rem);font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:var(--fsp-dim);white-space:nowrap;margin:0}
.fsp-jobs{display:flex;flex-direction:column;min-height:0;min-width:0;background:var(--fw-hover,transparent)}
.fsp-jobs{position:relative}
.fsp-job-dot[data-glyph=clock]{color:var(--ui-text-secondary);font-size:var(--fw-fs,.75rem)}
.fsp-job.is-uncollected[data-state=done] .fsp-job-dot:empty::before{background:transparent;border-color:var(--ui-accent);border-style:solid}
.fsp-job.is-uncollected .fsp-job-status{color:var(--ui-accent)}
.fsp-jobs-head{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 10px;flex:0 0 auto}
.fsp-jobs-body{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;padding:0 10px 8px;display:flex;flex-direction:column;gap:8px}
.fsp-jobs-section{display:flex;flex-direction:column;gap:4px}
.fsp-jobs-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.fsp-job{display:flex;align-items:flex-start;gap:7px;padding:5px 6px;border-radius:4px;min-width:0}
.fsp-job:hover{background:var(--fw-track)}
.fsp-job-dot{flex:0 0 12px;height:14px;display:inline-flex;align-items:center;justify-content:center;color:var(--ui-accent);font-size:var(--fw-fs,.75rem)}
.fsp-job-dot:empty::before{content:'';width:7px;height:7px;border-radius:50%;border:1.5px solid var(--ui-text-quaternary)}
.fsp-job[data-state=done] .fsp-job-dot:empty::before{background:var(--ui-green);border-color:var(--ui-green)}
.fsp-job[data-state=failed] .fsp-job-dot:empty::before{background:var(--ui-red);border-color:var(--ui-red)}
.fsp-job[data-state=interrupted] .fsp-job-dot:empty::before{border-color:var(--ui-text-tertiary)}
.fsp-job[data-state=cancelled] .fsp-job-dot:empty::before{border-style:solid;border-color:var(--ui-text-tertiary);background:linear-gradient(135deg,transparent calc(50% - .75px),var(--ui-text-tertiary) calc(50% - .75px),var(--ui-text-tertiary) calc(50% + .75px),transparent calc(50% + .75px))}
.fsp-job-text{display:flex;flex-direction:column;min-width:0;flex:1 1 auto}
.fsp-job-title{display:flex;gap:5px;min-width:0;color:var(--ui-text-primary)}
.fsp-job-module{flex:0 0 auto;color:var(--fsp-dim)}
.fsp-job-label{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.fsp-job-label.is-file{display:flex;min-width:0}
.fsp-job-name-a{flex:0 1 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.fsp-job-name-b{flex:none;white-space:nowrap}
.fsp-job-status{font-size:var(--fw-fs,.75rem);color:var(--fsp-dim);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fsp-job[data-state=failed] .fsp-job-status{color:var(--ui-red);white-space:normal}
.fsp-note{margin:0;font-size:var(--fw-fs,.75rem);color:var(--fsp-dim)}
.fsp-note.is-error{color:var(--ui-red)}
.fsp-job-cancel{flex:0 0 24px;width:24px;height:24px;margin:-3px -2px -3px 0;border:0;border-radius:3px;background:transparent;color:var(--fsp-dim);font-size:var(--fw-fs,.75rem);line-height:1;cursor:pointer;opacity:0}
.fsp-job:hover .fsp-job-cancel,.fsp-job-cancel:focus-visible{opacity:1}
.fsp-job-cancel:hover{background:var(--fw-row-sel);color:var(--ui-text-primary)}
.fsp-job-cancel:focus-visible{outline:2px solid var(--ui-accent);outline-offset:0}
@media (hover:none){.fsp-job-cancel{opacity:1}}
.fsp-icon-btn{border:0;background:transparent;color:var(--fsp-dim);cursor:pointer;font-size:var(--fw-fs,.75rem);padding:0 3px;line-height:1}
.fsp-icon-btn:hover{color:var(--ui-text-primary)}
.fsp.is-narrow .fsp-jobs.is-collapsed .fsp-jobs-head{padding:2px 8px}
.fsp.is-narrow .fsp-jobs.is-collapsed .fsp-jobs-expand{padding:2px 0}
.fsp-thumb-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.fsp-thumb-empty{display:flex;align-items:center;justify-content:center;width:100%;height:100%;font-size:var(--fw-fs,.75rem);color:var(--fsp-dim)}
/* Header: Media sits beside the modules, same weight as a segment. */
/* Media screen */
/* w12-o-frame M-161: secondary text = the Hermes tier (AA in both themes), not a 72 % mix. */
.fsp-media{--fsp-m-fg2:var(--ui-text-secondary);display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;font-size:var(--fw-fs,.75rem)}
.fsp-media.is-narrow{font-size:var(--fw-fs,.75rem)}
.fsp-m-top{display:flex;align-items:center;gap:10px;min-width:0;padding:8px 12px;border-bottom:1px solid var(--fw-line);flex:0 0 auto}
.fsp-m-back{display:inline-flex;align-items:center;gap:4px;flex:0 0 auto;min-height:var(--fw-ctl-h-sm,1.5rem);border:0;border-radius:var(--fw-r1,3px);background:transparent;color:var(--ui-text-primary);padding:2px 4px 2px 0;font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;white-space:nowrap}
.fsp-m-back:hover{text-decoration:underline;text-underline-offset:3px}
.fsp-m-back .fw-ic{width:var(--fw-fs-title);height:var(--fw-fs-title);flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round} /* w39-p2-wins item 5: the chev-l glyph, was a typed ‹ */
.fsp-m-h{margin:0;font-size:var(--fw-fs-title,.875rem);font-weight:600;color:var(--ui-text-primary)}
.fsp-m-scope{min-width:0;flex:0 1 auto;font-size:var(--fw-fs,.75rem);color:var(--fsp-m-fg2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fsp-m-filters{display:flex;align-items:center;gap:10px;min-width:0;padding:8px 12px;flex:0 0 auto}
.fsp-m-chips{display:flex;gap:6px;min-width:0;flex:1 1 auto;overflow-x:auto;scrollbar-width:none}
.fsp-m-chips::-webkit-scrollbar{display:none}
.fsp-m-chip{flex:0 0 auto;display:inline-flex;align-items:center;gap:5px;height:26px;border:1px solid var(--fw-line-strong);border-radius:999px;background:transparent;color:var(--ui-text-secondary);padding:0 11px;font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;white-space:nowrap}
.fsp-m-chip:hover{border-color:var(--fw-line-strong);color:var(--ui-text-primary)}
.fsp-m-chip b{font-weight:500;color:var(--fsp-m-fg2);font-variant-numeric:tabular-nums}
.fsp-m-chip[aria-pressed=true]{background:var(--fw-sel-bg,var(--background,var(--ui-bg-chrome)));box-shadow:var(--fw-sel-shadow,0 0.0625rem 0.125rem color-mix(in srgb,#000 5%,transparent));border-color:transparent;color:var(--ui-text-primary)}
.fsp-m-chip[aria-pressed=true] b{color:var(--ui-text-primary)}
.fsp-m-chip:focus-visible,.fsp-m-btn:focus-visible,.fsp-m-back:focus-visible,.fsp-m-sort button:focus-visible,.fsp-m-keep:focus-visible,.fsp-m-sortsel select:focus-visible{outline:2px solid var(--ui-accent);outline-offset:2px}
/* w12-o-frame M-159/M-162: the source tabs and sort toggles = a Hermes SegmentedControl: neutral track (2 px padding, radius 5), options 24 px, radius 3. */
.fsp-m-sort{flex:0 0 auto;display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:5px;border:0;background:var(--fw-sel-track,color-mix(in srgb,var(--ui-base) 7%,transparent))}
.fsp-m-ctl-l{padding:0 6px 0 5px;font-size:var(--fw-fs,.75rem);color:var(--fsp-m-fg2)}
.fsp-m-sort button{height:24px;border:1px solid transparent;background:transparent;color:var(--ui-text-secondary);padding:0 9px;border-radius:3px;font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;white-space:nowrap}
.fsp-m-sort button:hover{color:var(--ui-text-primary)}
.fsp-m-sort button[aria-pressed=true]{background:var(--fw-sel-bg,var(--background,var(--ui-bg-chrome)));box-shadow:var(--fw-sel-shadow,0 0.0625rem 0.125rem color-mix(in srgb,#000 5%,transparent));border-color:transparent;color:var(--ui-text-primary)}
.fsp-m-size button{min-width:26px;padding:0 6px}
.fsp-m-sortsel{flex:0 0 auto;display:inline-flex;align-items:center;gap:5px;color:var(--fsp-m-fg2);font-size:var(--fw-fs,.75rem)}
.fsp-m-sortsel select{height:26px;border:1px solid var(--fw-line-strong);border-radius:4px;background:var(--fw-track);color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);padding:0 4px}
.fsp-m-hint{margin:0;font-size:var(--fw-fs,.75rem);color:var(--fsp-m-fg2)}
.fsp-m-hint.is-error{color:var(--ui-red)}
.fsp-m-note{padding:0 12px 6px}
.fsp-m-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:28px;padding:0 11px;border:1px solid var(--fw-line-strong);border-radius:4px;background:var(--fw-track);color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;white-space:nowrap}
.fsp-m-btn:hover:not(:disabled){border-color:var(--fw-line-strong)}
.fsp-m-btn:disabled{opacity:.4;cursor:default}
.fsp-m-btn.is-on{background:var(--fw-sel-bg,var(--background,var(--ui-bg-chrome)));box-shadow:var(--fw-sel-shadow,0 0.0625rem 0.125rem color-mix(in srgb,#000 5%,transparent));border-color:transparent;color:var(--ui-text-primary)}
.fsp-m-btn.is-ghost{background:transparent;border-color:transparent;color:var(--ui-text-secondary)}
.fsp-m-btn.is-small{height:24px;padding:0 8px;font-size:var(--fw-fs,.75rem)}
.fsp-m-btn.is-primary{background:var(--dt-primary-solid,var(--ui-accent));border-color:var(--dt-primary-solid,var(--ui-accent));color:var(--dt-primary-solid-foreground,#141618);font-weight:600}
.fsp-m-btn.is-primary:hover:not(:disabled){filter:brightness(1.08);color:var(--dt-primary-solid-foreground,#141618)}
.fsp-m-selbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;padding:6px 12px;border-top:1px solid var(--fw-line);border-bottom:1px solid var(--fw-line);background:color-mix(in srgb,var(--ui-accent) 9%,transparent);color:var(--ui-text-primary);flex:0 0 auto}
.fsp-m-selbar b{font-weight:600}
.fsp-m-body{flex:1 1 auto;min-height:0;min-width:0;display:flex}
.fsp-m-grid{--tile:210px;list-style:none;margin:0;flex:1 1 auto;min-width:0;min-height:0;overflow-y:auto;overflow-x:hidden;padding:6px 14px 18px;display:grid;grid-template-columns:repeat(auto-fill,minmax(var(--tile),1fr));gap:22px 14px;align-content:start;scrollbar-width:thin}
.fsp-m-grid[data-size=s]{--tile:150px}
.fsp-m-grid[data-size=l]{--tile:300px}
.fsp-m-grid.is-empty{display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding-top:16px}
.fsp-m-cell{min-width:0}
.fsp-m-tile{display:flex;flex-direction:column;gap:2px;width:100%;padding:0 0 2px;border:0;border-radius:6px;background:transparent;cursor:pointer;color:inherit;font:inherit;text-align:left}
.fsp-m-frame{position:relative;display:block;width:100%;aspect-ratio:1;border-radius:0;overflow:hidden;background:#0a0a0b;outline:1px solid var(--fw-line);outline-offset:-1px;margin-bottom:5px}
.fsp-m-frame .fsp-m-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.fsp-m-frame .fsp-thumb-empty{position:absolute;inset:0}
.fsp-m-tile:hover .fsp-m-frame{outline-color:var(--fw-line-strong)}
/* Ring outside the picture with a dark gap: visible on any image colour. */
/* w12-o-frame M-160/M-163 (board 3): the selected / picked library tile = a 2 px ring in --ui-text-primary outside the picture, no accent ring, tint or name colour. */
.fsp-m-tile.is-selected .fsp-m-frame,.fsp-m-tile.is-picked .fsp-m-frame{outline:2px solid var(--ui-text-primary);outline-offset:2px}
.fsp-m-tile.is-selected .fsp-m-name{color:var(--ui-text-primary);font-weight:600}
.fsp-m-tile:focus-visible{outline:2px solid var(--ui-text-primary);outline-offset:3px}
.fsp-m-name{display:block;min-width:0;padding:0 2px;font-size:var(--fw-fs,.75rem);line-height:1.35;color:var(--ui-text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fsp-m-sub{display:block;min-width:0;padding:0 2px;font-size:var(--fw-fs,.75rem);line-height:1.35;color:var(--fsp-m-fg2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
.fsp-m-badge{position:absolute;z-index:1;display:inline-flex;align-items:center;justify-content:center;gap:3px;height:20px;min-width:20px;padding:0 6px;border-radius:10px;background:#000000c7;color:#fff;font-size:var(--fw-fs,.75rem);font-weight:600;line-height:1;font-variant-numeric:tabular-nums;white-space:nowrap}
.fsp-m-badge.is-kept{top:6px;right:6px;color:#fff;padding:0 5px}
.fsp-m-badge.is-dur{left:6px;bottom:6px}
.fsp-m-badge.is-pill{left:6px;bottom:6px}
.fsp-m-where{color:var(--fsp-m-fg2)}
.fsp-m-link{flex:0 0 auto;height:24px;padding:0 4px;border:0;background:transparent;color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.fsp-m-link:hover{color:var(--ui-accent)}
.fsp-m-link:focus-visible{outline:2px solid var(--ui-accent);outline-offset:2px}
.fsp-m-filters.has-source .fsp-m-chips{border-left:1px solid var(--fw-line-strong);padding-left:10px}
.fsp-media.is-narrow .fsp-m-filters.has-source .fsp-m-chips{border-left:0;padding-left:0}
.fsp-m-check{position:absolute;z-index:1;left:6px;top:6px;width:18px;height:18px;border-radius:4px;border:1.5px solid #ffffffd9;background:#00000099;color:#141618;font-size:var(--fw-fs,.75rem);line-height:15px;text-align:center}
.fsp-m-tile.is-picked .fsp-m-check{background:var(--ui-text-primary);border-color:var(--ui-text-primary);color:var(--ui-bg-chrome)}
.fsp-m-detail{flex:0 0 380px;width:380px;min-height:0;overflow-y:auto;overflow-x:hidden;border-left:1px solid var(--fw-line);background:var(--fw-row-sel);padding:14px;display:flex;flex-direction:column;gap:14px;scrollbar-width:thin}
.fsp-m-detail.is-empty{justify-content:center;align-items:center;text-align:center}
.fsp-m-dhead{position:relative;display:flex;flex-direction:column;gap:8px;min-width:0}
.fsp-m-close{position:absolute;top:-2px;right:-2px;width:26px;height:26px;border:1px solid var(--fw-line-strong);border-radius:4px;background:var(--fw-track);color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer}
.fsp-m-close:focus-visible{outline:2px solid var(--ui-accent);outline-offset:2px}
.fsp-m-prev{position:relative;width:100%;aspect-ratio:1;border-radius:0;overflow:hidden;background:#0a0a0b;outline:1px solid var(--fw-line);outline-offset:-1px;display:flex;align-items:center;justify-content:center}
.fsp-m-prev.is-video{aspect-ratio:16/10}
.fsp-m-prev img,.fsp-m-prev video{width:100%;height:100%;object-fit:contain;display:block;background:#000}
.fsp-m-poster{position:relative;width:100%;height:100%}
.fsp-m-poster img{width:100%;height:100%;object-fit:contain}
.fsp-m-poster-note{position:absolute;left:0;right:0;bottom:0;padding:16px 10px 8px;background:linear-gradient(transparent,#000000e0 55%);font-size:var(--fw-fs,.75rem);color:#e9e7e4}
.fsp-m-dtitle{display:flex;flex-direction:column;gap:2px;min-width:0}
.fsp-m-title{margin:0;font-size:var(--fw-fs-title,.875rem);font-weight:600;color:var(--ui-text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fsp-m-meta{font-size:var(--fw-fs,.75rem);color:var(--fsp-m-fg2)}
.fsp-m-dlabel{font-size:var(--fw-fs,.75rem);font-weight:600;color:var(--ui-text-primary);white-space:nowrap}
.fsp-m-pblock,.fsp-m-sblock{display:flex;flex-direction:column;gap:6px;min-width:0}
.fsp-m-phead{display:flex;align-items:center;gap:8px;min-width:0;min-height:24px}
.fsp-m-copy{display:inline-flex;align-items:center;gap:8px;min-width:0}
.fsp-m-copied{font-size:var(--fw-fs,.75rem);color:var(--ui-green,#7fc98f);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fsp-m-copied.is-error{color:var(--ui-red);white-space:normal}
.fsp-m-prompt{margin:0;font-size:var(--fw-fs,.75rem);line-height:1.5;color:var(--ui-text-primary);background:var(--fw-track);border:1px solid var(--fw-line);border-radius:4px;padding:8px 10px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow-y:auto}
.fsp-m-prompt.is-missing{color:var(--fsp-m-fg2);font-style:italic}
.fsp-m-kv{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 14px;margin:0;font-size:var(--fw-fs,.75rem)}
.fsp-m-kv dt{color:var(--fsp-m-fg2)}
.fsp-m-kv dd{margin:0;color:var(--ui-text-primary);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.fsp-m-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding-top:2px}
.fsp-m-actions .is-primary{height:32px;padding:0 16px;font-size:var(--fw-fs,.75rem)}
.fsp-m-keep{display:inline-flex;align-items:center;gap:5px;height:32px;padding:0 13px;border:1px solid var(--fw-line-strong);border-radius:4px;background:transparent;color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;white-space:nowrap}
.fsp-m-keep:hover:not(:disabled){background:var(--fw-track)}
.fsp-m-keep:disabled{opacity:.55;cursor:default}
.fsp-m-keep.is-kept{border-color:var(--ui-accent);background:color-mix(in srgb,var(--ui-accent) 20%,transparent);cursor:default;font-weight:600}
.fsp-m-keep.is-kept span{color:var(--ui-text-primary)}
.fsp-m-mini{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.fsp-m-mini li{aspect-ratio:1;border-radius:0;overflow:hidden;border:1px solid var(--fw-line);background:#0a0a0b}
.fsp-m-mini .fsp-m-img{width:100%;height:100%;object-fit:cover;display:block}
.fsp-m-compare{flex:1 1 auto;min-height:0;min-width:0;display:flex;flex-direction:column;container-type:size}
.fsp-m-cbar{display:flex;align-items:center;gap:8px;padding:6px 12px;flex:0 0 auto}
.fsp-m-cpair{flex:1 1 auto;min-height:0;display:flex;gap:12px;justify-content:center;align-items:flex-start;padding:0 12px 12px}
.fsp-m-cmp{margin:0;display:flex;flex-direction:column;gap:4px;min-width:0}
.fsp-m-cbox{position:relative;width:min(100cqh - 70px,(100cqw - 36px) / 2);aspect-ratio:1;border-radius:0;overflow:hidden;background:#0a0a0b;border:1px solid var(--fw-line);display:flex;align-items:center;justify-content:center}
.fsp-m-cbox img{width:100%;height:100%;object-fit:contain;display:block}
.fsp-m-ccap{max-width:min(100cqh - 70px,(100cqw - 36px) / 2);font-size:var(--fw-fs,.75rem);color:var(--fsp-m-fg2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* Narrow (tile beside chat): grid on top, a compact detail below it. */
.fsp-media.is-narrow .fsp-m-top{gap:8px;padding:6px 10px}
.fsp-media.is-narrow .fsp-m-filters{gap:6px 8px;padding:6px 10px;flex-wrap:wrap}
.fsp-media.is-narrow .fsp-m-chips{flex:1 1 100%}
.fsp-media.is-narrow .fsp-m-note{padding:0 10px 6px}
.fsp-media.is-narrow .fsp-m-chip{height:24px;padding:0 9px;font-size:var(--fw-fs,.75rem)}
.fsp-media.is-narrow .fsp-m-sort button{padding:0 6px;font-size:var(--fw-fs,.75rem)}
.fsp-media.is-narrow .fsp-m-size button{min-width:22px}
.fsp-media.is-narrow .fsp-m-body{flex-direction:column}
.fsp-media.is-narrow .fsp-m-grid{--tile:150px;gap:10px 8px;padding:2px 10px 10px}
.fsp-media.is-narrow .fsp-m-grid[data-size=s]{--tile:100px}
.fsp-media.is-narrow .fsp-m-grid[data-size=l]{--tile:230px}
.fsp-media.is-narrow .fsp-m-name{font-size:var(--fw-fs,.75rem)}
.fsp-media.is-narrow .fsp-m-sub{font-size:var(--fw-fs,.75rem)}
.fsp-media.is-narrow .fsp-m-badge{height:18px;min-width:18px;font-size:var(--fw-fs,.75rem);font-weight:600;padding:0 5px}
.fsp-media.is-narrow .fsp-m-detail{flex:0 0 auto;width:auto;max-height:46%;border-left:0;border-top:1px solid var(--fw-line-strong);box-shadow:0 -10px 14px -10px #000;padding:10px 10px 12px;display:grid;grid-template-columns:96px minmax(0,1fr);grid-auto-rows:min-content;gap:8px 12px;align-content:start}
.fsp-media.is-narrow .fsp-m-detail.is-empty{display:flex}
.fsp-media.is-narrow .fsp-m-dhead{display:contents}
.fsp-media.is-narrow .fsp-m-prev{grid-column:1;grid-row:1 / span 2;align-self:start}
.fsp-media.is-narrow .fsp-m-dtitle{grid-column:2;grid-row:1;padding-right:34px}
.fsp-media.is-narrow .fsp-m-close{top:10px;right:10px}
.fsp-media.is-narrow .fsp-m-detail{position:relative}
.fsp-media.is-narrow .fsp-m-pblock{grid-column:2;grid-row:2}
.fsp-media.is-narrow .fsp-m-sblock{grid-column:1 / -1;grid-row:3}
.fsp-media.is-narrow .fsp-m-kv{grid-template-columns:auto minmax(0,1fr) auto minmax(0,1fr);gap:3px 12px}
.fsp-media.is-narrow .fsp-m-actions{grid-column:1 / -1;grid-row:4}
.fsp-media.is-narrow .fsp-m-detail > .fsp-m-title,.fsp-media.is-narrow .fsp-m-detail > .fsp-m-mini,.fsp-media.is-narrow .fsp-m-detail > .fsp-m-hint{grid-column:1 / -1}
.fsp-media.is-narrow .fsp-m-title{font-size:var(--fw-fs,.75rem);white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.fsp-media.is-narrow .fsp-m-meta{font-size:var(--fw-fs,.75rem)}
.fsp-media.is-narrow .fsp-m-prompt{font-size:var(--fw-fs,.75rem);max-height:64px;padding:5px 8px}
.fsp-media.is-narrow .fsp-m-kv{font-size:var(--fw-fs,.75rem)}
.fsp-media.is-narrow .fsp-m-dlabel{font-size:var(--fw-fs,.75rem)}
.fsp-media.is-narrow .fsp-m-actions .is-primary,.fsp-media.is-narrow .fsp-m-keep{height:28px;font-size:var(--fw-fs,.75rem)}
.fsp-modules.is-away [aria-pressed=true]{box-shadow:none}
/* Add to film: one secondary action, an inline confirm panel, an In film mark. */
.fsp-film{display:inline-flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0;max-width:100%;font-size:var(--fw-fs,.75rem);line-height:1.35}
.fsp-film-row{display:flex;min-width:0;grid-column:1 / -1}
.fsp-film.has-panel{flex-basis:100%;display:flex}
.fsp-film-btn{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 11px;border:1px solid var(--fw-line-strong);border-radius:4px;background:var(--fw-track);color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;white-space:nowrap}
.fsp-film-btn:disabled{opacity:.55;cursor:default}
.fsp-film-btn.is-primary{height:32px;background:var(--ui-accent);border-color:var(--ui-accent);color:#141618;font-weight:600}
.fsp-film-btn.is-primary:disabled{opacity:.6}
.fsp-film-btn.is-ghost{background:transparent;border-color:var(--fw-line-strong);color:var(--ui-text-primary)}
.fsp-film-acts .fsp-film-btn{height:32px}
.fsp-film-why{color:var(--ui-text-secondary);font-size:var(--fw-fs,.75rem)}
.fsp-film-in{display:inline-flex;align-items:center;height:28px;padding:0 9px;border:1px solid color-mix(in srgb,var(--ui-green,#5fbf77) 60%,transparent);border-radius:4px;color:var(--ui-text-primary);font-size:var(--fw-fs,.75rem);white-space:nowrap}
.fsp-film-panel{scroll-margin:12px;display:flex;flex-direction:column;gap:8px;width:min(420px,100%);padding:10px;border:1px solid var(--fw-line-strong);border-radius:6px;background:var(--fw-row-sel);box-shadow:0 6px 18px -8px #000}
.fsp-film-what{display:flex;gap:10px;align-items:center;min-width:0}
.fsp-film-thumb{flex:0 0 64px;width:64px;height:64px;object-fit:cover;border-radius:0;background:#0d0e10}
.fsp-film-text{display:flex;flex-direction:column;gap:2px;min-width:0}
.fsp-film-name{font-weight:600;color:var(--ui-text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fsp-film-where{color:var(--ui-text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fsp-film-note{color:var(--ui-text-secondary);text-wrap:pretty}
.fsp-film-msg{margin:0;color:var(--ui-text-primary)}
.fsp-film-details{color:var(--ui-text-secondary);font-size:var(--fw-fs,.75rem)}
.fsp-film-details code{display:block;white-space:pre-wrap;word-break:break-all;font-size:var(--fw-fs,.75rem)}
.fsp-film-acts{display:flex;gap:16px;align-items:center}
/* Lane 1.2.6 (issue #18): room under Hermes' self-drawn window buttons. The page root carries data-wc-room (and the
   lengths --fsp-wc-top / --fsp-wc-right, from its own edges) only while Hermes publishes html[data-window-controls-end]
   AND its block [data-window-controls] lies over this page (page/window-controls-room.js); never in the classic look,
   on macOS, in a browser host or in a split tile away from the corner. Each frame page's top-right element makes room
   once, here: a right column starts below the buttons, a full-width top bar ends before them. A page narrower than
   Hermes' compact breakpoint (data-wc-room=below) starts below the buttons as a whole. */
.fsp[data-wc-room=below]{box-sizing:border-box;padding-top:var(--fsp-wc-top)}
.fsp[data-wc-room=side] .fw.is-right>.fw-insp,.fsp[data-wc-room=side] .fw.fsh>.fw-insp,.fsp[data-wc-room=side] .tlv-main>.tli,.fsp[data-wc-room=side] .tlv-over,
.fsp[data-wc-room=side] .fim.fmu[data-aei=docked] .aei.mpro-aside,.fsp[data-wc-room=side] .tldp:not(.is-compact) .tldq{padding-top:var(--fsp-wc-top)}
/* In compact Deliver the window controls extend past the cut header into the notice below it. */
.fsp[data-wc-room=side] .tldp.is-compact .tlv-hermes,
.fsp[data-wc-room=side] .fss2-top,.fsp[data-wc-room=side] .fw.no-controls .fw-bar,.fsp[data-wc-room=side] .tlv-main:not(:has(>.tli)) .tlv-bar,
.fsp[data-wc-room=side] .fim.fmu:not([data-aei=docked])>.fmu-head,.fsp[data-wc-room=side] .tldp.is-compact .tldp-cuthead{padding-right:var(--fsp-wc-right)}
/* Audio without the docked inspector: the tool row right under the track header is the second full-width row, and the
   buttons (--fsp-wc-top 55 px) reach below the header's 36 px into it, so that row ends before them as well. */
.fsp[data-wc-room=side] .fim.fmu:not([data-aei=docked]) .mpro-col>.atr:first-child{padding-right:var(--fsp-wc-right)}
/* Script: the inspector column and the narrow drawers start under the page's own top bar. */
.fsp[data-wc-room=side] .fss2-insp{padding-top:max(0px,calc(var(--fsp-wc-top) - var(--fw-bar-h,36px)))}
@container fim (max-width:899px){
  /* Image and Video below 900 px: the bar is the top row up to the right edge; an open side sheet covers the page. */
  .fsp[data-wc-room=side] .fw .fw-bar{padding-right:var(--fsp-wc-right)}
  .fsp[data-wc-room=side] .fw.is-right>.fw-insp,.fsp[data-wc-room=side] .fw.fsh>.fw-insp{padding-top:0}
  .fsp[data-wc-room=side] .fw[data-sheet]:not([data-ws=edit][data-sheet=controls])>.fw-insp,.fsp[data-wc-room=side] .fw[data-sheet=dock]>.fw-dock{padding-top:var(--fsp-wc-top)}
}
/* The Media library replaces the page below the frame bar. Its tool bar is the top row up to the right
   edge and ends before the buttons; its Details column starts below them. The large view covers the page and measures
   its own box (media-compare.js, useWindowControlsRoom on the dialog): its top bar ends before the buttons and is as
   tall as they reach, so the picture and the info column start below them. */
.fsp[data-wc-room=side] .fml-bar,.fsp[data-wc-room=side] .fsp-media.is-narrow .fml-bar{padding-right:var(--fsp-wc-right)}
.fsp[data-wc-room=side] .fml-insp{padding-top:max(0px,calc(var(--fsp-wc-top) - var(--fw-bar-h,36px)))}
.fsp-lb[data-wc-room] .fsp-lb-top{box-sizing:border-box;padding-right:var(--fsp-wc-right);min-height:var(--fsp-wc-top)}
`

const FILM_SUITE_PAGE_CSS_ALL = FILM_SUITE_PAGE_CSS + EMPTY_WELL_CSS // w33-design GEM-201 point 11: the shared empty well on every page
export { FILM_SUITE_PAGE_CSS_ALL as FILM_SUITE_PAGE_CSS };
