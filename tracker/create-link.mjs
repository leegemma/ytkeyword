// 개인 연결 파일은 공개 저장소 밖, 소유자 전용 디렉터리에만 만든다.
import { mkdirSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const dir = join(homedir(),'Library','Application Support','ytkeyword');
const key = readFileSync(join(dir,'track-token'),'utf8').trim();
if (!/^[\w-]{43}$/.test(key)) throw new Error('잘못된 연결 키');
const out = join(dir,'추적 서버 연결.html');
mkdirSync(dir,{recursive:true,mode:0o700});
writeFileSync(out,`<!doctype html><html lang="ko"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>ytkeyword · 개인 서버 연결</title>
<style>
body{background:#141416;color:#f5f5f7;max-width:500px;margin:14vh auto;padding:22px;font:16px/1.6 system-ui}
h1{font-size:25px}p{color:#bbb}button{font:inherit;font-weight:650;border:0;padding:12px 20px;background:#47d880;border-radius:10px;cursor:pointer}#copy{color:#eee;background:#34343b}
</style>
<h1>ytkeyword · 추적 서버 연결</h1>
<p>연결할 브라우저에서 한 번만 실행하세요. 이 파일에 개인 연결 키가 들어 있으므로 공유하지 마세요.</p>
<button id="pair">사이트 열고 연결하기</button> <button id="copy">키 복사</button>
<p id="status" role="status"></p>
<script>
const site='https://leegemma.github.io', key='${key}';
let client;
const message=document.getElementById('status');
document.getElementById('pair').onclick=()=>{
 client=window.open(site+'/ytkeyword/?v=p2#tracking-connect','_blank');
 message.textContent=client?'새 탭을 여는 중입니다.':'팝업을 허용하거나 키를 복사해 사이트의 추적 → 서버 연결에서 붙여 넣으세요.';
};
window.addEventListener('message',e=>{
 if(!client||e.source!==client||e.origin!==site||e.data!=='yt-track-ready')return;
 client.postMessage({ytTrackerToken:key},site);
 client=null;
 message.textContent='사이트로 연결 키를 전달했습니다. 열린 탭에서 확인하세요.';
});
document.getElementById('copy').onclick=async()=>{
 await navigator.clipboard.writeText(key);
 message.textContent='복사했습니다. 추적 → 서버 연결에 붙여 넣으세요. 다른 곳에 공유하지 마세요.';
};
</script></html>`,{mode:0o600});
chmodSync(out,0o600);
