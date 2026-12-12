'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
const scripts=Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g),m=>m[1]);
const engine=scripts.find(s=>s.includes('const Genesis ='));
const {Game,DT,RADIUS,TYPES,wrap}=Function('module',engine+';return Genesis;')({});
const run = (g,seconds,turn=0,boost=false)=>{
  for(let i=0;i<Math.round(seconds/DT);i++) g.tick({turn,boost});
};
const dist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);

test('Seed reproduces the layout, with a safe runway and reachable pickup spacing',()=>{
  for(let seed=0;seed<200;seed++){
    const g=new Game(seed);
    assert.deepEqual(g.food,new Game(seed).food);
    assert.equal(g.rocks.length,6);
    for(const o of g.rocks){
      assert.ok(Math.hypot(o.x,o.z)<RADIUS-6);
      assert.ok(Math.abs(o.x)>=6 || o.z<=-17);
      assert.ok(g.rocks.every(p=>p===o || dist(o,p)>=11));
    }
    for(const type in TYPES) assert.equal(g.food.filter(f=>f.type===type).length,TYPES[type].count);
    for(const f of g.food){
      assert.ok(g.rocks.every(o=>dist(o,f)>o.r+2.35));
      assert.ok(g.food.every(p=>f===p || dist(p,f)>3));
      assert.ok(g.trail.every(t=>dist(t,f)>=2));
    }
  }
});
test('Steering ramps up, has a fixed limit and release holds the last heading',()=>{
  const g=new Game(9), l=new Game(9);
  run(g,.1,1);const start=g.yaw;
  run(g,.7,1);const a=g.yaw;
  run(g,.1,1);const b=g.yaw;
  run(g,.1,1);const c=g.yaw;
  assert.ok(b-a>start*4);
  assert.ok(Math.abs((b-a)-(c-b))<1e-8);
  run(l,1,-1);
  assert.equal(l.yaw,-c);
  run(g,.6);
  assert.ok(Math.abs(wrap(g.yaw-c))<1e-8);
});
test('Both hands accelerate straight and cannot spend energy below zero',()=>{
  const g=new Game(83);g.rocks=[];
  g.food=[];
  run(g,1,1,true);
  assert.equal(g.yaw,0);
  assert.ok(g.speed>7 && g.energy<75);
  run(g,4,0,true);
  assert.equal(g.energy,0);
  assert.equal(g.boost,false);
  run(g,1);
  assert.ok(g.energy>0 && g.speed<4.4);
});
test('Blue, gold and violet apply distinct effects and replacements',()=>{
  const g=new Game(0);
  g.food=[];
  for(const type in TYPES){
    g.food.push({...g.head,type});
    const {points,target}=g;
    g.energy=0;
    run(g,DT);
    assert.equal(g.points,points+TYPES[type].score);
    assert.ok(Math.abs(g.target-target-TYPES[type].growth)<1e-8);
    assert.ok(g.energy>=TYPES[type].charge);
  }
  assert.ok(g.length<g.target);
  run(g,1);
  assert.equal(g.food.length,3);
  // Four metres of growth are limited by distance travelled during violet.
  close(g.length,8+g.distance-4.35*DT,.001);
  run(g,.15);
  assert.equal(g.length,g.target);
});

const close=(a,b,epsilon=1e-8)=>assert.ok(Math.abs(a-b)<epsilon, a+' vs '+b);
function clearArena(){
  const g=new Game(12);
  g.food=[];g.rocks=[];
  return g;
}
function collect(g,type){
  g.food=[{...g.head,type}];
  g.pickUp();
}
test('Every blue immediately raises the base, including blue 100 and 101',()=>{
  const g=clearArena();
  const shown=new Set([g.speed.toFixed(2)]);
  for(let i=1;i<=192;i++){
    const before=g.speed;
    collect(g,'blue');
    close(g.speed-before,i<=100?.03:.01);
    close(g.speed,g.cruise);
    shown.add(g.speed.toFixed(2));
  }
  assert.equal(shown.size,193);
  close(g.cruise,8.27);
  assert.equal(g.target,200);
  assert.equal(g.points,19200);
  assert.equal(g.result,'');
});

test('Gold and violet replace one another for 3 s, then restore the updated base',()=>{
  for(const [color,factor] of [['gold',1.15],['violet',.85]]){
    const g=clearArena();
    g.place=()=>{};
    collect(g,color==='gold'?'violet':'gold');
    collect(g,color);
    assert.equal(g.target,11);
    close(g.effectLeft,3);
    run(g,1);
    collect(g,'blue');
    close(g.effectLeft,2);
    close(g.cruise,4.38);
    run(g,1.9);
    close(g.speed,g.cruise*factor,.001);
    run(g,2.1);
    assert.equal(g.paceEffect,'');
    close(g.speed,4.38,.001);
    assert.equal(g.points,500);
  }
});

test('The boost never exceeds its cap even late in a gold effect',()=>{
  const g=clearArena();
  g.blueCount=120;
  collect(g,'gold');
  run(g,1,1,true);
  assert.ok(g.speed>10.4&&g.speed<=10.5);
  close(g.yaw,0);
});

test('Straight approaches warn in advance, then lose without automatic steering',()=>{
  for(const cause of ['tower','edge','body']){
    const g=clearArena();
    if(cause==='tower')g.rocks=[{x:0,z:-4,r:1.6}];
    if(cause==='body'){
      g.length=g.target=40;
      g.trail=Array.from({length:224},(_,i)=>i<85?{x:0,z:10+.18*i}:{x:.18*(i-159),z:-1});
    }
    let warned=0;
    for(let i=0;i<1200&&!g.result;i++){
      g.tick({turn:0});
      if(!warned&&g.hazard===cause&&g.danger>.24)warned=g.time;
    }
    assert.ok(warned>0&&g.time-warned>.8,cause);
    assert.equal(g.result,'lost');
    assert.equal(g.cause,cause);
    assert.equal(g.events.at(-1).kind,'lost');
    close(g.yaw,0);
    const end=g.time;
    run(g,1);
    assert.equal(g.time,end);
  }
});

test('A near miss beside the head is allowed, but touching the head is fatal',()=>{
  const g=clearArena();
  g.rocks=[{x:1.80,z:10.58,r:1}];
  g.scan();assert.equal(g.result,'');
  g.rocks[0].x=1.74;g.scan();
  assert.equal(g.cause,'tower');
});

test('The colour is earned even when a collision ends the same tick',()=>{
  const g=clearArena();
  g.head.z=-28.02;g.length=39.98;g.target=40;
  run(g,DT);
  assert.equal(g.cause,'edge');
  assert.equal(g.stage,1);
  assert.equal(g.length,40);
});

test('A blue during the final growth counts, and victory waits for actual length',()=>{
  const g=clearArena();
  g.length=g.target=197;
  g.food=[{x:1.45,z:10,type:'gold'},{x:-1.45,z:8.6,type:'blue'}];
  run(g,DT);
  assert.equal(g.target,200);
  assert.equal(g.result,'');
  run(g,1);
  assert.equal(g.blueCount,1);
  assert.equal(g.points,450);
  assert.equal(g.result,'won');
  assert.equal(g.percent,100);
});

test('A collision on the last tick still takes precedence over victory',()=>{
  const g=clearArena();
  g.head.z=-28.02;g.length=199.98;g.target=200;
  run(g,DT);
  assert.equal(g.result,'lost');
  assert.equal(g.cause,'edge');
});

test('Genesis is winnable via steering alone with all four colour changes',()=>{
  // Seed 28, one digit per quarter second. 0 turns left, 1 holds course, 2 turns right.
  const moves='0000212112022212212001122210122020112121121221112212121220000222122212200002212212120122121221011111212112120102220021221220000212222001122200121221212210001112220111122210011111212211121112220110110112201121101102222002211112001222210001221112121111211022221101112011122101121222001212212101020222211001121122112111110022212210122110112022220011100122012121122211212221110001212222022122220000100111000102110111000021221110110010010021122000002222221222121221011121221212111221001121221122201111012221001022212';
  const g=new Game(28),stages=[];
  assert.equal(g.percent,4);
  for(const action of moves){
    for(let i=0;i<30&&!g.result;i++){
      const before=g.stage;
      g.tick({turn:Number(action)-1});
      if(g.stage!==before)stages.push(Math.floor(g.length));
    }
  }
  assert.deepEqual(stages,[40,80,120,160]);
  assert.equal(g.length,200);
  assert.equal(g.result,'won');
  assert.equal(g.points,20800);
  assert.equal(g.blueCount,108);
  close(g.cruise,7.43);
  close(g.time,127.542,.001);
});

test('Self-contained scripts, controls, guide and references match the game',()=>{
  assert.doesNotMatch(html,/<script[^>]+src=|<(?:link|img)[^>]+(?:href|src)="(?!data:)/i);
  for(const js of scripts)new Function(js);
  const ids=Array.from(html.matchAll(/\sid="([^"]+)"/g),m=>m[1]);
  assert.equal(ids.length,new Set(ids).size);
  for(const [,id] of html.matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.includes(id),id);
  for(const [,id] of html.matchAll(/aria-controls="([^"]+)"/g))assert.ok(ids.includes(id),id);
  assert.match(html,/200 metri/);
  assert.match(html,/dal 101° blu/i);
  assert.match(html,/15% per 3 s/);
  assert.doesNotMatch(html,/55% dell.arena|Solo progresso|EXPLORE_GOAL|per 5 secondi/);
});
