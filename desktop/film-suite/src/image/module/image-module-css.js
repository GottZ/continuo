// The Image module's one style sheet: every part's CSS in cascade order (split out of film-suite-image-module.js,
// lane w39-p2-green: the module had grown past the 800-line cap). The order is the cascade: keep it.
import { HISTORY_ROW_CSS } from "../history/image-history-ui.js";
import { FIM_CSS, FW_CSS } from "../../shared/ui/theme.js";
import { IMAGE_WORKBENCH_CSS } from "../builder-ui/image-workbench-css.js";
import { GEN_LAYER_CSS } from "./parts/gen-layer-css.js";
import { OUTPAINT_CSS } from "./parts/outpaint-css.js";
import { IMAGE_G1_CSS } from "./image-g1.js";
import { MIX_ALL_CSS, TAT_CSS, TAT_MIX_CSS } from "./parts/tat-css.js";
import { DEV_PRESETS_CSS } from "./parts/develop-presets-css.js";
import { FW_NAV_CSS } from "../canvas-nav/canvas-nav.js";
import { RELIGHT_CSS } from "./parts/relight-css.js";
import { FW_CANVAS_VIEW_CSS } from "../canvas-nav/canvas-view.js";
import { CROP_CSS } from "./parts/crop-css.js";
import { SEL_CSS } from "../selection/sel-ui.js";
import { BOX_CSS } from "../box/box-css.js";
import { OUTPUT_CSS } from "../output/use-image-output.js";
import { STYLE_BROWSER_CSS } from "../styles/style-browser-css.js";
import { FW_SORT_CSS } from "../../shared/ui/components/sortable-list.js";
import { FW_PICK_CSS } from "../../shared/ui/components/pick-row.js";
import { LORA_BROWSER_CSS } from "../loras/lora-browser-css.js";
import { GRADING_CSS } from "./parts/grading-css.js";
import { PANEL_CSS } from "../panel/panel-css.js";
import { GENERATION_CSS } from "../panel/generation-panel.js";
import { COMPARE_CSS } from "../compare/compare-css.js";
import { IMPORT_CSS } from "../import/use-image-import.js";
import { MODEL_DOWNLOAD_CSS } from "../components/model-download.js";

export const IMAGE_MODULE_CSS = HISTORY_ROW_CSS + IMAGE_WORKBENCH_CSS + FIM_CSS + FW_CSS + FW_SORT_CSS + FW_PICK_CSS + STYLE_BROWSER_CSS + LORA_BROWSER_CSS + FW_NAV_CSS + TAT_CSS + TAT_MIX_CSS + MIX_ALL_CSS + DEV_PRESETS_CSS + RELIGHT_CSS + GEN_LAYER_CSS + FW_CANVAS_VIEW_CSS + CROP_CSS + GRADING_CSS + PANEL_CSS + GENERATION_CSS + SEL_CSS + COMPARE_CSS + OUTPAINT_CSS + IMPORT_CSS + BOX_CSS + OUTPUT_CSS + IMAGE_G1_CSS + MODEL_DOWNLOAD_CSS;
