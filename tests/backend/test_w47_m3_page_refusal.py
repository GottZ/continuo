"""The Image workbench shows an invalid H3 setting before a take."""
import subprocess
from tests.backend.helpers import repository_root


def test_page_exposes_control_refusal_beside_generate():
    source = (repository_root() / 'desktop/film-suite/src/image/module/film-suite-image-module.js').read_text(encoding='utf-8')
    why_line = next(line for line in source.splitlines() if 'const whyShown =' in line)
    script = "const vm=require('vm'), assert=require('assert'); const line=process.argv[1].replace('const whyShown =', 'this.result ='); " \
             "let c={generateWhy:'Switch at must be before the last step',presetBlocked:'Switch at must be before the last step'," \
             "w:{imageTarget:{controlError:'Switch at must be before the last step'}}}; vm.createContext(c);vm.runInContext(line,c);" \
             "assert.strictEqual(c.result,c.generateWhy);"
    result = subprocess.run(['node', '-e', script, why_line], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


def test_impossible_explicit_control_names_the_setting_on_the_page(tmp_path):
    script = tmp_path / 'page.cjs'
    script.write_text(r"""
const fs=require('fs'),vm=require('vm'),assert=require('assert');
let source=fs.readFileSync(process.argv[2],'utf8').split('// w31-fix4')[0];
source=source.replace(/^import .*;\s*$/gm,'').replace('export function useImageTarget','function useImageTarget');
let state=[],cursor=0;
const ctx={IMAGE_PRESENTATION:{family:{id:'minimax_h3_image'}},storageGet:(k,v)=>v,storageSet:()=>{},imageVariantRunnable:()=>true,
 rest:()=>Promise.resolve({state:'ready_static'}),useState:init=>{let i=cursor++;if(!(i in state))state[i]=typeof init==='function'?init():init;
 return [state[i],v=>state[i]=typeof v==='function'?v(state[i]):v]},useEffect:()=>{},captionPromptNote:()=>''};
vm.createContext(ctx);vm.runInContext(source+'\nthis.hook=useImageTarget',ctx);
const d={target_id:'minimax-h3-image-create-v1',request_schema:'s',controls:[{id:'steps',label:'Steps',default:6},
 {id:'switch_at',label:'Switch at',default:3},{id:'second_pass_start',label:'Second pass from step',default:4}],media_roles:[]};
d.run={before_last_step:['switch_at','second_pass_start']};
const c={families:[{id:'minimax_h3_image',variants:[{id:'create',workflow:d}]}]};
function render(){cursor=0;return ctx.hook(c,'create','scope')}
let t=render();t.setControl('steps',2);t=render();assert(!t.controlError);
t.setControl('switch_at',2);t=render();assert.strictEqual(t.controlError,'Switch at must be before the last step');assert(t.blocked);
""", encoding='utf-8')
    source = repository_root() / 'desktop/film-suite/src/image/workbench/parts/use-image-target.js'
    result = subprocess.run(['node', str(script), str(source)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
