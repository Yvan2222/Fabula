"""Дракончик в формате Blockbench 4.10: группы, повороты, развёртка коробкой и по граням, сетка, анимация крыльев и хвоста."""
import base64, json, sys, random, struct, zlib
random.seed(2)
W=H=64
px=[[(0,0,0,0)]*W for _ in range(H)]
def fill(x,y,w,h,c,n=14):
    for j in range(y,y+h):
        for i in range(x,x+w):
            k=random.randint(-n,n); px[j][i]=tuple(max(0,min(255,v+k)) for v in c)+(255,)
def png():
    raw=b''.join(b'\0'+bytes(v for p in r for v in p) for r in px)
    ch=lambda t,d:struct.pack('>I',len(d))+t+d+struct.pack('>I',zlib.crc32(t+d))
    return b'\x89PNG\r\n\x1a\n'+ch(b'IHDR',struct.pack('>IIBBBBB',W,H,8,6,0,0,0))+ch(b'IDAT',zlib.compress(raw))+ch(b'IEND',b'')
# тело 8×7×14 развёрткой коробкой с (0,0): ширина 2*(14+8)=44, высота 21
fill(0,0,44,21,(150,40,48)); fill(22,0,8,14,(214,170,110))     # низ тела светлый
# голова 6×6×7 с (0,24): 26×13, глаза на передней грани (x 7..13, y 31..37)
fill(0,24,26,13,(168,48,52)); px[33][8]=px[33][11]=(255,220,90,255); px[34][8]=px[34][11]=(255,160,40,255)
fill(32,24,16,16,(96,26,40)); fill(0,44,16,8,(130,34,44)); fill(48,24,8,8,(240,226,190))
n=[0]
def uid(): n[0]+=1; return f'{n[0]:08x}-0000-4000-8000-000000000000'
E=[]
def cube(name,f,t,o,uv=None,off=None,rot=None,**k):
    e=dict(name=name,box_uv=off is not None,rescale=False,locked=False,color=1,origin=o,uuid=uid(),type='cube',**{'from':f},to=t,autouv=0,visibility=True,**k)
    if rot: e['rotation']=rot
    if off is not None: e['uv_offset']=off
    e['faces']={s:dict(uv=uv or [0,0,1,1],texture=0) for s in('north','east','south','west','up','down')}
    E.append(e); return e['uuid']
body=cube('body',[-4,8,-7],[4,15,7],[0,0,0],off=[0,0])
head=cube('head',[-3,14,-14],[3,20,-7],[0,14,-7],off=[0,24])
horn=[cube('horn',[x,19,-9],[x+1,23,-8],[x+.5,19,-8.5],uv=[48,24,52,28],rot=[-25,0,12*(-1 if x<0 else 1)]) for x in(-3,2)]
legs=[cube('leg',[x,0,z],[x+3,9,z+3],[x+1.5,9,z+1.5],uv=[0,44,3,52]) for x in(-4.5,1.5) for z in(-6,3)]
tail=[cube('tail1',[-2.5,9,7],[2.5,13,15],[0,11,7],uv=[0,44,8,48]),cube('tail2',[-1.5,9.5,15],[1.5,12.5,24],[0,11,15],uv=[4,44,13,47])]
wing=dict(name='wing',color=2,origin=[4,15,-2],rotation=[0,0,0],shading='flat',visibility=True,locked=False,uuid=uid(),type='mesh',
  vertices=dict(a=[0,0,0],b=[18,6,-3],c=[16,-4,8],d=[0,-1,9]),faces=dict(f1=dict(uv=dict(a=[32,24],b=[48,24],c=[48,40],d=[32,40]),vertices=['a','b','d','c'],texture=0)))
w2=json.loads(json.dumps(wing)); w2['uuid']=uid(); w2['origin']=[-4,15,-2]; w2['vertices']=dict(a=[0,0,0],b=[-18,6,-3],c=[-16,-4,8],d=[0,-1,9])
E+= [wing,w2]
def group(name,o,ch,rot=None): return dict(name=name,origin=o,rotation=rot or [0,0,0],color=0,uuid=uid(),export=True,isOpen=True,locked=False,visibility=True,children=ch)
G=dict(head=group('head',[0,14,-7],[head,*horn],[10,0,0]),wl=group('wing_left',[4,15,-2],[wing['uuid']]),wr=group('wing_right',[-4,15,-2],[w2['uuid']]),t2=group('tail2',[0,11,15],[tail[1]],[-12,0,0]))
G['tail']=group('tail',[0,11,7],[tail[0],G['t2']],[-14,0,0])
root=group('dragon',[0,0,0],[body,*legs,G['head'],G['wl'],G['wr'],G['tail']])
def keys(ch,rows,interp='linear'): return [dict(channel=ch,data_points=[dict(x=str(x),y=str(y),z=str(z))],uuid=uid(),time=t,color=-1,interpolation=interp) for t,(x,y,z) in rows]
def anim(name,length,an,loop='loop'): return dict(uuid=uid(),name=name,loop=loop,override=False,length=length,snapping=24,selected=False,anim_time_update='',blend_weight='',start_delay='',loop_delay='',animators={G[k]['uuid']:dict(name=G[k]['name'],type='bone',keyframes=v) for k,v in an.items()})
A=[anim('полёт',1.0,dict(wl=keys('rotation',[(0,(0,0,-30)),(.5,(0,0,35)),(1,(0,0,-30))],'catmullrom'),wr=keys('rotation',[(0,(0,0,30)),(.5,(0,0,-35)),(1,(0,0,30))],'catmullrom'),tail=keys('rotation',[(0,(0,15,0)),(.5,(0,-15,0)),(1,(0,15,0))]),head=keys('position',[(0,(0,0,0)),(.5,(0,1,0)),(1,(0,0,0))]))),
   anim('укус',.6,dict(head=keys('rotation',[(0,(0,0,0)),(.25,(-30,0,0)),(.4,(25,0,0)),(.6,(0,0,0))])),'once')]
M=dict(meta=dict(format_version='4.10',model_format='free',box_uv=False),name='дракон',model_identifier='',visible_box=[1,1,0],resolution=dict(width=W,height=H),elements=E,outliner=[root],
  textures=[dict(path='C:\\Users\\a\\дракон.png',name='дракон.png',folder='',namespace='',id='0',width=W,height=H,uv_width=W,uv_height=H,particle=False,render_mode='default',visible=True,internal=True,saved=False,uuid=uid(),source='data:image/png;base64,'+base64.b64encode(png()).decode())],animations=A)
open(sys.argv[1],'w').write(json.dumps(M,ensure_ascii=False))
