<?php
/**
 * ShePower 2027 — registration app: Mega Summit (Kochi) at /register/ and Roadshows (TVM, CLT, TCR) at /roadshow/
 *
 * Install: Code Snippets → Add New → PHP, paste this whole file, "Run everywhere", Activate.
 * It renders only on the pages with slugs "register" (Mega Summit) and "roadshow" (Roadshows); the header/footer stay.
 * Each registration carries an explicit eventCode (SP27-KOCHI, SP27-TVM, SP27-CLT, SP27-TCR); the two pages never share categories.
 *
 * Phase 2 (this version): UI only. SHEPOWER_REG_LIVE is false, so nothing is sent anywhere;
 * the final step shows a preview confirmation. Phase 4 adds the server-side submission route.
 * No secrets live in this file.
 */
if (!defined('ABSPATH')) exit;

if (!defined('SHEPOWER_REG_LIVE')) define('SHEPOWER_REG_LIVE', false);

function shepower_reg_is_page(): bool {
    return is_page(['register', 'roadshow']);
}

add_action('wp_enqueue_scripts', function () {
    if (!shepower_reg_is_page()) return;
    wp_register_style('shepower-reg', false, [], '1.1.0');
    wp_enqueue_style('shepower-reg');
    wp_add_inline_style('shepower-reg', shepower_reg_css());
    wp_register_script('shepower-reg', false, [], '1.1.0', true);
    wp_enqueue_script('shepower-reg');
    wp_add_inline_script('shepower-reg', 'window.SPREG=' . wp_json_encode([
        'live'     => (bool) SHEPOWER_REG_LIVE,
        'mode'     => is_page('roadshow') ? 'roadshow' : 'summit',
        'endpoint' => esc_url_raw(rest_url('shepower/v1/register')),
        'nonce'    => wp_create_nonce('wp_rest'),
    ]) . ';' . shepower_reg_js());
});

// Replace the page content with the app; the page itself keeps the theme header/footer.
add_filter('the_content', function ($content) {
    if (!shepower_reg_is_page() || !in_the_loop() || !is_main_query()) return $content;
    return shepower_reg_html();
}, 20);

// ---- Generated from integrations/wordpress/register-app/ (app.css, app.html, app.js) by build.mjs. Edit those files, then rebuild.
function shepower_reg_css(): string {
    return '#spr{--o:var(--ocean,#173B68);--r:var(--royal,#285A91);--i:var(--ice,#E8F1F8);--w:var(--softwhite,#FAFCFE);--p:var(--powder,#A9C5DF);--err:#B42318;--ok:#1F7A4D;
  font-family:var(--font-sans,"Plus Jakarta Sans"),system-ui,sans-serif;color:var(--o);max-width:1080px;margin:0 auto;padding:clamp(2rem,6vw,5rem) clamp(1rem,4vw,2rem) 5rem;line-height:1.6}
#spr button,#spr input,#spr select,#spr textarea{white-space:normal;text-transform:none;letter-spacing:normal;box-shadow:none;text-shadow:none;margin:0;border-radius:0;line-height:1.4}
#spr a.spr-btn{text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
#spr *{box-sizing:border-box}
#spr h1,#spr h2,#spr h3{font-family:var(--font-serif,"Cormorant Garamond"),Georgia,serif;font-weight:500;line-height:1.1;margin:0;color:var(--o)}
#spr .spr-eyebrow{font-size:.72rem;font-weight:600;letter-spacing:.18em;text-transform:uppercase;color:var(--r);margin:0 0 .75rem}
#spr .spr-head{max-width:640px;margin-bottom:2.5rem}
#spr .spr-head h1{font-size:clamp(2.4rem,6vw,3.6rem)}
#spr .spr-head p{margin:1rem 0 0;color:#3d5675;font-size:1rem}
#spr .spr-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1rem}
@media(max-width:960px){
#spr .spr-cards{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:560px){
#spr .spr-cards{grid-template-columns:1fr}}
#spr .spr-meta{display:inline-block;margin:1.25rem 0 0;padding:.45rem .8rem;border-left:2px solid var(--r);background:var(--i);font-size:.82rem;font-weight:600;color:var(--o)}
#spr .spr-meta:empty{display:none}
#spr .spr-cards.spr-n3{grid-template-columns:repeat(3,minmax(0,1fr))}
@media(max-width:720px){
#spr .spr-cards.spr-n3{grid-template-columns:1fr}}
#spr .spr-card{min-height:100%}
#spr .spr-hint strong{font-weight:600;color:var(--o)}
#spr .spr-card{display:flex;flex-direction:column;gap:.6rem;text-align:left;background:#fff;border:1px solid var(--p);padding:1.5rem;cursor:pointer;font:inherit;color:inherit;transition:border-color .2s,box-shadow .2s,transform .2s}
#spr .spr-card:hover{border-color:var(--r);box-shadow:0 10px 30px rgba(23,59,104,.08);transform:translateY(-2px)}
#spr .spr-card:focus-visible,#spr .spr-btn:focus-visible,#spr .spr-loc input:focus-visible+span,#spr input:focus-visible,#spr select:focus-visible,#spr textarea:focus-visible{outline:2px solid var(--r);outline-offset:2px}
#spr .spr-card h2{font-size:1.75rem}
#spr .spr-card p{margin:0;font-size:.9rem;color:#3d5675;flex:1}
#spr .spr-tag{align-self:flex-start;font-size:.68rem;font-weight:600;letter-spacing:.14em;text-transform:uppercase;padding:.3rem .6rem;background:var(--i);color:var(--o)}
#spr .spr-card .spr-go{font-size:.72rem;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--r)}
#spr .spr-panel{background:#fff;border:1px solid var(--p);padding:clamp(1.25rem,4vw,2.5rem);max-width:760px}
#spr .spr-top{display:flex;justify-content:space-between;align-items:center;gap:1rem;margin-bottom:1.5rem;flex-wrap:wrap}
#spr .spr-back{background:none;border:0;padding:0;font:inherit;font-size:.8rem;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--r);cursor:pointer}
#spr .spr-steps{display:flex;gap:.4rem;list-style:none;margin:0 0 .5rem;padding:0}
#spr .spr-steps li{flex:1;height:4px;background:var(--i)}
#spr .spr-steps li.on{background:var(--r)}
#spr .spr-steplabel{font-size:.8rem;color:#3d5675;margin:0 0 1.75rem}
#spr .spr-panel h2{font-size:2rem;margin-bottom:.25rem}
#spr .spr-grid{display:grid;grid-template-columns:1fr 1fr;gap:1rem 1.25rem}
@media(max-width:640px){
#spr .spr-grid{grid-template-columns:1fr}}
#spr .spr-f{display:flex;flex-direction:column;gap:.35rem}
#spr .spr-f.full{grid-column:1/-1}
#spr label,#spr legend{font-size:.82rem;font-weight:600;color:var(--o)}
#spr .req{color:var(--err)}
#spr input,#spr select,#spr textarea{font:inherit;font-size:1rem;color:var(--o);background:var(--w);border:1px solid var(--p);border-radius:0;padding:.75rem .85rem;width:100%;min-height:48px}
#spr textarea{min-height:110px;resize:vertical}
#spr [aria-invalid=true]{border-color:var(--err);background:#fff8f7}
#spr .spr-hint{font-size:.78rem;color:#5b7290}
#spr .spr-err{font-size:.78rem;color:var(--err);min-height:0}
#spr fieldset{border:0;padding:0;margin:0}
#spr .spr-locs{display:grid;grid-template-columns:repeat(3,1fr);gap:.75rem;margin-top:.5rem}
@media(max-width:560px){
#spr .spr-locs{grid-template-columns:1fr}}
#spr .spr-loc{position:relative;display:block;cursor:pointer}
#spr .spr-loc input{position:absolute;opacity:0;width:1px;height:1px}
#spr .spr-loc span{display:block;border:1px solid var(--p);padding:.9rem 1rem;background:var(--w);font-weight:600}
#spr .spr-loc small{display:block;font-weight:400;color:#5b7290;font-size:.78rem}
#spr .spr-loc input:checked+span{border-color:var(--r);background:var(--i);box-shadow:inset 0 0 0 1px var(--r)}
#spr .spr-actions{display:flex;justify-content:space-between;gap:1rem;margin-top:2rem;flex-wrap:wrap}
#spr .spr-btn{font:inherit;font-size:.75rem;font-weight:600;letter-spacing:.16em;text-transform:uppercase;padding:1rem 1.75rem;border:1px solid var(--o);background:var(--o);color:var(--w);cursor:pointer;min-height:48px;transition:background .2s}
#spr .spr-btn:hover{background:var(--r);border-color:var(--r)}
#spr .spr-btn.ghost{background:transparent;color:var(--o)}
#spr .spr-btn.ghost:hover{background:var(--i)}
#spr .spr-btn[disabled]{opacity:.6;cursor:progress}
#spr .spr-att{border:1px solid var(--i);padding:1rem;margin-top:.75rem}
#spr .spr-att h3{font-size:1.2rem;margin-bottom:.75rem;font-family:inherit;font-weight:600}
#spr .spr-review{margin:0;display:grid;grid-template-columns:minmax(120px,30%) 1fr;gap:.5rem 1rem;font-size:.92rem}
#spr .spr-review dt{color:#5b7290}
#spr .spr-review dd{margin:0;word-break:break-word}
#spr .spr-check{display:flex;gap:.75rem;align-items:flex-start;margin-top:1.5rem}
#spr .spr-check input{width:20px;min-height:20px;height:20px;margin-top:.2rem;flex:none}
#spr .spr-check label{font-weight:400;font-size:.88rem}
#spr .spr-alert{padding:.9rem 1rem;margin-bottom:1.25rem;font-size:.9rem;border-left:3px solid var(--err);background:#fff8f7;color:var(--err)}
#spr .spr-done{text-align:left}
#spr .spr-done .spr-mark{width:48px;height:48px;border-radius:50%;background:var(--i);display:grid;place-items:center;color:var(--ok);font-size:1.5rem;margin-bottom:1rem}
#spr .spr-done p{color:#3d5675}
#spr .spr-ref{display:inline-block;font-weight:600;letter-spacing:.06em;background:var(--i);padding:.35rem .7rem;margin:.25rem 0 1rem}
#spr .spr-note{font-size:.8rem;color:#5b7290;margin-top:1rem}
#spr .spr-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
#spr .spr-hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}';
}

function shepower_reg_html(): string {
    return '<div class="spr" id="spr">
  <div class="spr-head">
    <p class="spr-eyebrow" id="spr-eyebrow">She Power 2027</p>
    <h1 id="spr-title">Registration</h1>
    <p id="spr-intro"></p>
    <p class="spr-meta" id="spr-meta"></p>
  </div>
  <div id="spr-view" aria-live="polite"></div>
  <noscript><p>Please enable JavaScript to register.</p></noscript>
</div>';
}

function shepower_reg_js(): string {
    return '(function(){
\'use strict\';
var CFG=window.SPREG||{live:false};
var MODE=CFG.mode===\'roadshow\'?\'roadshow\':\'summit\';
var SITES={
 summit:{eyebrow:\'She Power 2027 · Mega Summit\',title:\'ShePower 2027 — Mega Summit, Kochi\',
  intro:\'Choose a registration type. It takes about two minutes, and you can review everything before you submit.\',meta:\'Venue city: Kochi, Kerala\',cta:\'Register\',back:\'All registration types\',
  cats:{
   delegate:{title:\'Delegate Pass\',tag:\'Paid\',desc:\'Full access to the summit sessions, networking and experiences.\',event:\'SP27-KOCHI\',eventLabel:\'Mega Summit · Kochi\',
    steps:[[\'Your details\',[\'fullName\',\'email\',\'phone\']],[\'Professional\',[\'organization\',\'designation\']]]},
   speaker:{title:\'Speaker Pass\',tag:\'By invitation / approval\',desc:\'Apply to share expertise and experience at the summit.\',event:\'SP27-KOCHI\',eventLabel:\'Mega Summit · Kochi\',
    steps:[[\'Your details\',[\'fullName\',\'email\',\'phone\']],[\'Your profile\',[\'organization\',\'designation\',\'profile\',\'experience\',\'profileUrl\']]]},
   media:{title:\'Media\',tag:\'Free · Approval required\',desc:\'Media accreditation for journalists and creators.\',event:\'SP27-KOCHI\',eventLabel:\'Mega Summit · Kochi\',
    steps:[[\'Your details\',[\'fullName\',\'email\',\'phone\']],[\'Media credentials\',[\'organization\',\'designation\',\'mediaId\',\'profileUrl\']]]},
   student:{title:\'Student Group\',tag:\'Group registration\',desc:\'Institutional participation for student groups.\',event:\'SP27-KOCHI\',eventLabel:\'Mega Summit · Kochi\',
    steps:[[\'Institution\',[\'institution\',\'coordinator\',\'email\',\'phone\']],[\'Students\',[\'studentCount\',\'students\']]]}}},
 roadshow:{eyebrow:\'She Power 2027 · Roadshows\',title:\'ShePower 2027 — Roadshows\',
  intro:\'Bringing leadership, conversations and opportunities closer to women across Kerala.\',meta:\'Roadshows are separate from the Kochi Mega Summit. Dates and venues will be announced.\',cta:\'Register for this roadshow\',back:\'All roadshows\',
  cats:{
   tvm:{title:\'Thiruvananthapuram\',tag:\'TVM\',desc:\'ShePower Roadshow in the capital city. Date and venue to be announced.\',event:\'SP27-TVM\',eventLabel:\'Roadshow · Thiruvananthapuram\',
    optional:[\'organization\'],steps:[[\'Your details\',[\'fullName\',\'email\',\'phone\',\'organization\']]]},
   calicut:{title:\'Calicut\',tag:\'CLT\',desc:\'ShePower Roadshow in Kozhikode. Date and venue to be announced.\',event:\'SP27-CLT\',eventLabel:\'Roadshow · Calicut\',
    optional:[\'organization\'],steps:[[\'Your details\',[\'fullName\',\'email\',\'phone\',\'organization\']]]},
   thrissur:{title:\'Thrissur\',tag:\'TCR\',desc:\'ShePower Roadshow in the cultural capital. Date and venue to be announced.\',event:\'SP27-TCR\',eventLabel:\'Roadshow · Thrissur\',
    optional:[\'organization\'],steps:[[\'Your details\',[\'fullName\',\'email\',\'phone\',\'organization\']]]}}}
};
var SITE=SITES[MODE],CATS=SITE.cats;
var F={
 fullName:{label:\'Full name\',type:\'text\',req:1,ac:\'name\',max:120},
 email:{label:\'Email\',type:\'email\',req:1,ac:\'email\',max:200},
 phone:{label:\'Phone\',type:\'tel\',req:1,ac:\'tel\',hint:\'Include the country code if outside India.\',max:20},
 organization:{label:\'Organization\',type:\'text\',req:1,ac:\'organization\',max:160},
 designation:{label:\'Designation\',type:\'text\',req:1,ac:\'organization-title\',max:120},
 profile:{label:\'Professional profile\',type:\'textarea\',req:1,full:1,hint:\'A short bio, in under 150 words.\',max:1500},
 experience:{label:\'Experience\',type:\'textarea\',req:1,full:1,hint:\'Topics you speak on and past speaking experience.\',max:1500},
 profileUrl:{label:\'Profile or portfolio URL\',type:\'url\',req:0,full:1,ac:\'url\',max:300,ph:\'https://\'},
 mediaId:{label:\'Media ID or supporting document\',type:\'file\',req:1,full:1,hint:\'PDF, JPG or PNG, up to 5 MB.\'},
 institution:{label:\'Institution / college name\',type:\'text\',req:1,full:1,ac:\'organization\',max:200},
 coordinator:{label:\'Faculty coordinator\',type:\'text\',req:1,ac:\'name\',max:120},
 studentCount:{label:\'Number of students\',type:\'number\',req:1,min:1,max:100},
 students:{label:\'Student details\',type:\'students\'}
};
F.email.labelFor={student:\'Coordinator email\'};F.phone.labelFor={student:\'Coordinator phone\'};
F.organization.labelFor={media:\'Media organization\'};

var view=document.getElementById(\'spr-view\'), st=null;
[\'eyebrow\',\'title\',\'intro\',\'meta\'].forEach(function(k){var el=document.getElementById(\'spr-\'+k);if(el)el.textContent=SITE[k]});
function esc(s){return String(s==null?\'\':s).replace(/[&<>"\']/g,function(c){return{\'&\':\'&amp;\',\'<\':\'&lt;\',\'>\':\'&gt;\',\'"\':\'&quot;\',"\'":\'&#39;\'}[c]})}
function isReq(k){return !!F[k].req&&(CATS[st.cat].optional||[]).indexOf(k)<0}
function lab(k){var f=F[k];return (f.labelFor&&f.labelFor[st.cat])||f.label}
function uid(){return \'web-\'+(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2))}

function home(){
 st=null; history.replaceState(null,\'\',location.pathname);
 view.innerHTML=\'<div class="spr-cards spr-n\'+Object.keys(CATS).length+\'">\'+Object.keys(CATS).map(function(k){var c=CATS[k];
  return \'<button type="button" class="spr-card" data-cat="\'+k+\'"><span class="spr-tag">\'+c.tag+\'</span><h2>\'+c.title+\'</h2><p>\'+c.desc+\'</p><span class="spr-go">\'+SITE.cta+\' →</span></button>\'}).join(\'\')+\'</div>\';
 view.querySelectorAll(\'[data-cat]\').forEach(function(b){b.onclick=function(){start(b.dataset.cat)}});
}
function start(cat){st={cat:cat,step:0,data:{studentCount:\'\',students:[]},sub:uid()};history.replaceState(null,\'\',\'#\'+cat);render();focusTop()}
function focusTop(){var h=view.querySelector(\'h2\');if(h){h.setAttribute(\'tabindex\',\'-1\');h.focus({preventScroll:true});}document.getElementById(\'spr\').scrollIntoView({behavior:\'smooth\',block:\'start\'})}

function field(k){
 var f=F[k],v=st.data[k]==null?\'\':st.data[k],id=\'spr-\'+k,req=isReq(k)?\' <span class="req" aria-hidden="true">*</span>\':\'\',
  hint=f.hint?\'<span class="spr-hint" id="\'+id+\'-h">\'+f.hint+\'</span>\':\'\',
  desc=\' aria-describedby="\'+(f.hint?id+\'-h \':\'\')+id+\'-e"\',err=\'<span class="spr-err" id="\'+id+\'-e"></span>\',
  common=\' id="\'+id+\'" name="\'+k+\'"\'+(isReq(k)?\' required aria-required="true"\':\'\')+desc;
 if(f.type===\'students\') return \'<div class="spr-f full" id="spr-students"><p class="spr-hint">Enter each student\\\'s name. Email and phone are optional; each student gets their own QR ticket.</p><div id="spr-att"></div>\'+err.replace(id+\'-e\',\'spr-students-e\')+\'</div>\';
 var input=f.type===\'textarea\'?\'<textarea\'+common+\' maxlength="\'+f.max+\'">\'+esc(v)+\'</textarea>\':
  f.type===\'file\'?\'<input type="file"\'+common+\' accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png">\'+(st.data.mediaIdName?\'<span class="spr-hint">Selected: \'+esc(st.data.mediaIdName)+\'</span>\':\'\'):
  \'<input type="\'+f.type+\'"\'+common+\' value="\'+esc(v)+\'"\'+(f.ac?\' autocomplete="\'+f.ac+\'"\':\'\')+(f.max&&f.type!==\'number\'?\' maxlength="\'+f.max+\'"\':\'\')+(f.type===\'number\'?\' min="\'+f.min+\'" max="\'+f.max+\'" inputmode="numeric"\':\'\')+(f.type===\'tel\'?\' inputmode="tel"\':\'\')+(f.ph?\' placeholder="\'+f.ph+\'"\':\'\')+\'>\';
 return \'<div class="spr-f\'+(f.full?\' full\':\'\')+\'"><label for="\'+id+\'">\'+lab(k)+req+\'</label>\'+input+hint+err+\'</div>\';
}

function attendees(){
 var box=document.getElementById(\'spr-att\');if(!box)return;
 var n=Math.max(0,Math.min(100,parseInt(st.data.studentCount,10)||0));
 while(st.data.students.length<n)st.data.students.push({name:\'\',email:\'\',phone:\'\'});
 st.data.students.length=n;
 box.innerHTML=st.data.students.map(function(s,i){var p=\'spr-s\'+i;return \'<div class="spr-att"><h3>Student \'+(i+1)+\'</h3><div class="spr-grid">\'+
  \'<div class="spr-f"><label for="\'+p+\'n">Name <span class="req" aria-hidden="true">*</span></label><input id="\'+p+\'n" data-i="\'+i+\'" data-k="name" required aria-required="true" maxlength="120" value="\'+esc(s.name)+\'" aria-describedby="\'+p+\'n-e"><span class="spr-err" id="\'+p+\'n-e"></span></div>\'+
  \'<div class="spr-f"><label for="\'+p+\'e">Email</label><input id="\'+p+\'e" type="email" data-i="\'+i+\'" data-k="email" maxlength="200" value="\'+esc(s.email)+\'" aria-describedby="\'+p+\'e-e"><span class="spr-err" id="\'+p+\'e-e"></span></div>\'+
  \'<div class="spr-f"><label for="\'+p+\'p">Phone</label><input id="\'+p+\'p" type="tel" inputmode="tel" data-i="\'+i+\'" data-k="phone" maxlength="20" value="\'+esc(s.phone)+\'" aria-describedby="\'+p+\'p-e"><span class="spr-err" id="\'+p+\'p-e"></span></div></div></div>\'}).join(\'\');
 box.querySelectorAll(\'input\').forEach(function(el){el.oninput=function(){st.data.students[el.dataset.i][el.dataset.k]=el.value.trim()}});
}

function render(){
 var c=CATS[st.cat],steps=c.steps,total=steps.length+1,review=st.step===steps.length;
 var bar=\'<ol class="spr-steps" aria-hidden="true">\'+Array.from({length:total},function(_,i){return \'<li class="\'+(i<=st.step?\'on\':\'\')+\'"></li>\'}).join(\'\')+\'</ol>\'+
  \'<p class="spr-steplabel">Step \'+(st.step+1)+\' of \'+total+\' · \'+(review?\'Review\':steps[st.step][0])+\'</p>\';
 var body=review?reviewHtml():\'<div class="spr-grid">\'+steps[st.step][1].map(field).join(\'\')+\'</div>\';
 view.innerHTML=\'<div class="spr-panel"><div class="spr-top"><button type="button" class="spr-back" id="spr-change">← \'+SITE.back+\'</button><span class="spr-tag">\'+c.tag+\'</span></div>\'+
  bar+\'<h2>\'+(review?\'Review and submit\':c.title)+\'</h2><p class="spr-hint" style="margin:0 0 1.5rem">\'+(review?\'Check your details. You can go back to change anything.\':\'Event: <strong>\'+c.eventLabel+\'</strong>. Fields marked <span class="req">*</span> are required.\')+\'</p>\'+
  \'<div id="spr-alert" role="alert"></div><form id="spr-form" novalidate><div class="spr-hp" aria-hidden="true"><label>Leave empty<input name="website" tabindex="-1" autocomplete="off"></label></div>\'+body+
  \'<div class="spr-actions">\'+(st.step>0?\'<button type="button" class="spr-btn ghost" id="spr-prev">Back</button>\':\'<span></span>\')+
  \'<button type="submit" class="spr-btn" id="spr-next">\'+(review?submitLabel():\'Continue\')+\'</button></div></form></div>\';
 document.getElementById(\'spr-change\').onclick=home;
 var prev=document.getElementById(\'spr-prev\');if(prev)prev.onclick=function(){collect();st.step--;render();focusTop()};
 var cnt=document.getElementById(\'spr-studentCount\');if(cnt){cnt.oninput=function(){collect();attendees()}}
 attendees();
 document.getElementById(\'spr-form\').onsubmit=function(e){e.preventDefault();if(review)return submit();collect();if(validate()){st.step++;render();focusTop()}};
}
function submitLabel(){return {delegate:\'Submit and continue to payment\',student:\'Submit group and continue to payment\',speaker:\'Submit application\',media:\'Submit for accreditation\'}[st.cat]||\'Submit registration\'}

function collect(){
 var form=document.getElementById(\'spr-form\');if(!form)return;
 form.querySelectorAll(\'input[name],textarea[name],select[name]\').forEach(function(el){
  if(el.name===\'website\')return;
  if(el.type===\'radio\'){if(el.checked)st.data[el.name]=el.value;return}
  if(el.type===\'file\'){if(el.files&&el.files[0]){st.data.mediaIdFile=el.files[0];st.data.mediaIdName=el.files[0].name}return}
  st.data[el.name]=el.value.trim()});
}
var EMAIL=/^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/;
function digits(v){return String(v||\'\').replace(/\\D/g,\'\').length}
function check(k,v){
 var f=F[k];
 if(f.type===\'file\'){var file=st.data.mediaIdFile;if(!file)return f.req?\'Upload your media ID or a supporting document.\':\'\';
  if(!/\\.(pdf|jpe?g|png)$/i.test(file.name))return \'Use a PDF, JPG or PNG file.\';if(file.size>5*1024*1024)return \'The file must be 5 MB or smaller.\';return \'\'}
 if(isReq(k)&&!v)return lab(k)+\' is required.\';
 if(!v)return \'\';
 if(f.type===\'email\'&&!EMAIL.test(v))return \'Enter a valid email address, like name@example.com.\';
 if(f.type===\'tel\'&&(digits(v)<10||digits(v)>15))return \'Enter a phone number with 10 to 15 digits.\';
 if(f.type===\'url\'&&!/^https?:\\/\\/[^\\s.]+\\.[^\\s]+$/i.test(v))return \'Enter a full link starting with https://\';
 if(f.type===\'number\'){var n=parseInt(v,10);if(!(n>=f.min&&n<=f.max))return \'Enter a number from \'+f.min+\' to \'+f.max+\'.\'}
 if((k===\'fullName\'||k===\'coordinator\')&&v.length<2)return \'Enter the full name.\';
 return \'\';
}
function setErr(id,msg){var el=document.getElementById(id),e=document.getElementById(id+\'-e\');if(el)el.setAttribute(\'aria-invalid\',msg?\'true\':\'false\');if(e)e.textContent=msg}
function validate(){
 var bad=[],keys=CATS[st.cat].steps[st.step][1];
 keys.forEach(function(k){if(k===\'students\')return;var m=check(k,st.data[k]);setErr(\'spr-\'+k,m);if(m)bad.push(\'spr-\'+k)});
 if(keys.indexOf(\'students\')>-1){
  st.data.students.forEach(function(s,i){var p=\'spr-s\'+i,m;
   m=s.name.length<2?\'Enter the student\\\'s name.\':\'\';setErr(p+\'n\',m);if(m)bad.push(p+\'n\');
   m=s.email&&!EMAIL.test(s.email)?\'Enter a valid email or leave it empty.\':\'\';setErr(p+\'e\',m);if(m)bad.push(p+\'e\');
   m=s.phone&&(digits(s.phone)<10||digits(s.phone)>15)?\'Use 10 to 15 digits or leave it empty.\':\'\';setErr(p+\'p\',m);if(m)bad.push(p+\'p\')});
 }
 var a=document.getElementById(\'spr-alert\');
 a.innerHTML=bad.length?\'<div class="spr-alert">Please fix \'+bad.length+\' field\'+(bad.length>1?\'s\':\'\')+\' before continuing.</div>\':\'\';
 if(bad.length){var first=document.getElementById(bad[0]);var t=first&&(first.matches(\'fieldset\')?first.querySelector(\'input\'):first);if(t)t.focus()}
 return !bad.length;
}

function reviewHtml(){
  var rows=[\'<dt>Event</dt><dd>\'+esc(CATS[st.cat].eventLabel)+\'</dd>\'];CATS[st.cat].steps.forEach(function(s){s[1].forEach(function(k){
  var v=k===\'mediaId\'?st.data.mediaIdName:k===\'students\'?st.data.students.map(function(s){return s.name}).join(\', \'):st.data[k];
  rows.push(\'<dt>\'+esc(lab(k))+\'</dt><dd>\'+(v?esc(v):\'—\')+\'</dd>\')})});
 return \'<dl class="spr-review">\'+rows.join(\'\')+\'</dl><div class="spr-check"><input type="checkbox" id="spr-consent" required aria-required="true" aria-describedby="spr-consent-e"><label for="spr-consent">I confirm these details are correct and agree that Channeliam may contact me about She Power 2027 by email and WhatsApp.</label></div><span class="spr-err" id="spr-consent-e"></span>\';
}

function payload(){
 var d=st.data,p={eventCode:CATS[st.cat].event,registrationType:MODE,category:st.cat,submissionId:st.sub,consent:true};
 [\'fullName\',\'email\',\'phone\',\'organization\',\'designation\',\'profile\',\'experience\',\'profileUrl\',\'institution\',\'coordinator\',\'studentCount\'].forEach(function(k){if(d[k])p[k]=d[k]});
 if(st.cat===\'student\'){p.fullName=d.coordinator;p.organization=d.institution;p.students=d.students}
 return p;
}

function submit(){
 var c=document.getElementById(\'spr-consent\');
 if(!c.checked){setErr(\'spr-consent\',\'Please confirm to continue.\');c.focus();return}
 var btn=document.getElementById(\'spr-next\'),alert=document.getElementById(\'spr-alert\');
 if(document.querySelector(\'#spr-form [name=website]\').value)return; // bot
 btn.disabled=true;btn.textContent=\'Submitting…\';alert.innerHTML=\'\';
 if(!CFG.live){setTimeout(function(){done({preview:true,registrationNumber:\'PREVIEW\'})},600);return}
 var body=new FormData();body.append(\'payload\',JSON.stringify(payload()));if(st.data.mediaIdFile)body.append(\'mediaId\',st.data.mediaIdFile);
 fetch(CFG.endpoint,{method:\'POST\',body:body,headers:{\'X-WP-Nonce\':CFG.nonce},credentials:\'same-origin\'})
  .then(function(r){return r.json().catch(function(){return{}}).then(function(j){if(!r.ok)throw new Error(j.message||j.error||\'Registration failed. Please try again.\');return j})})
  .then(done)
  .catch(function(e){btn.disabled=false;btn.textContent=submitLabel();alert.innerHTML=\'<div class="spr-alert">\'+esc(e.message)+\' Your details are kept; you can try again.</div>\';alert.focus&&alert.focus()});
}

function done(res){
 var msg={
  delegate:[\'Registration received\',\'Next, complete the payment to confirm your Delegate Pass. Your QR ticket is emailed once payment is verified.\'],
  student:[\'Group registration received\',\'Next, complete the group payment. Each student\\\'s QR ticket is emailed to the coordinator once payment is verified.\'],
  speaker:[\'Application received\',\'Our programme team will review your application and contact you by email. There is nothing to pay.\'],
  media:[\'Accreditation request received\',\'We will review your request and email you. Your media pass is issued once approved.\']}[st.cat]
  ||[\'Registration received\',\'Thank you for registering for the \'+CATS[st.cat].title+\' roadshow. We will email you the date, venue and next steps once they are announced.\'];
 view.innerHTML=\'<div class="spr-panel spr-done" role="status"><div class="spr-mark" aria-hidden="true">✓</div><h2 tabindex="-1">\'+msg[0]+\'</h2>\'+
  \'<p>Your reference</p><span class="spr-ref">\'+esc(res.registrationNumber||\'\')+\'</span><p>\'+msg[1]+\'</p>\'+
  (res.preview?\'<p class="spr-note">Preview mode: nothing was sent. Registrations open once the CRM connection is switched on.</p>\':\'\')+
  \'<div class="spr-actions"><button type="button" class="spr-btn ghost" id="spr-again">Register someone else</button><a class="spr-btn" href="/">Back to She Power</a></div></div>\';
 document.getElementById(\'spr-again\').onclick=home;focusTop();
}

function route(){var h=location.hash.slice(1);if(CATS[h]){if(!st||st.cat!==h)start(h)}else if(!h)home()}
window.addEventListener(\'hashchange\',route);
route();
})();';
}
