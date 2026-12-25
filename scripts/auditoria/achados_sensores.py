"""achados_sensores.py <pasta das fontes> <pasta de saída>
Lê as nove estações e escreve auditoria_dados.json: sensores parados, desvios e o que já voltou. Só regra escrita aqui; nenhum achado digitado à mão."""
import json,glob,sys,os,datetime as D,statistics as S,collections as C
DW,PS=sys.argv[1:3];RD,EX,SA=os.path.join(DW,'relatorio_desempenho.json'),os.path.join(DW,'executivo.json'),os.path.join(PS,'auditoria_dados.json');US=['M%d'%i for i in range(1,10)];PAR=15   # dias sem mudar para dizer "parado": o maior trecho igual de um sensor que depois voltou sozinho é medido abaixo
A={}
for f in sorted(glob.glob(os.path.join(DW,'estacao_30min_*.json'))):
    j=json.load(open(f,encoding='utf-8'));t0=D.datetime.fromisoformat(j['inicio'])
    for u,E in j['estacoes'].items():
        for k,v in E.items():
            if isinstance(v,list):A.setdefault((u,k),{}).update({t0+D.timedelta(minutes=30*i):x for i,x in enumerate(v)})
dia=json.load(open(os.path.join(DW,'estacao_dia.json'),encoding='utf-8'))['serie'];X=C.defaultdict(dict)
for r in dia:X[r['u']][r['d']]=r
fim=max(t for t,x in A[('M2','gti')].items() if x is not None);uf=fim.strftime('%Y-%m-%d');dias=[d for d in sorted({r['d'] for r in dia}) if '2025-08-01'<=d<=uf]
iso=lambda t:t.strftime('%Y-%m-%dT%H:%M')
def trechos(u,k):
    T=[(t,x) for t,x in sorted(A[(u,k)].items()) if x is not None and t<=fim];o=[];a=0
    for i in range(1,len(T)+1):
        if i==len(T) or T[i][1]!=T[a][1]:o.append((T[a][0],T[i-1][0],T[a][1],i==len(T)));a=i
    return o
W=[];normal=0
SENS=[k for k in ('gti','alb_cima','dni','dif','t_amb','umid','vento','vento_dir','t_mod1','t_mod2','t_mod3','t_mod4','perda_suj1','perda_suj2','bateria')]
est={u:{} for u in US}
for u in US:
    par=C.defaultdict(list)
    for k in SENS:
        for a,b,v,ab in trechos(u,k):
            n=(b-a).total_seconds()/86400
            if n>PAR:par[k].append((a,b,v,ab))
            else:normal=max(normal,n)
    # trechos vizinhos do mesmo sensor (−0,1 e depois 0, sem voltar a variar) são a mesma parada
    for k,L in par.items():
        M=[list(L[0])]
        for t in L[1:]:
            if (t[0]-M[-1][1]).total_seconds()<2*86400:M[-1][1:]=[t[1],t[2],t[3]]
            else:M.append(list(t))
        par[k]=M
    if par.get('perda_suj1') or par.get('perda_suj2'):
        L1,L2=par.get('perda_suj1',[]),par.get('perda_suj2',[])
        for p,q in zip(L1,L2):
            ini=max(p[0],q[0]);ab=p[3] and q[3];b=max(p[1],q[1])
            falha=[t for t,x in A[(u,'gti')].items() if x is None and ini<t<=fim]
            W.append(dict(id=u+'-suj'+('' if ab else '-enc'),tipo='parado',g='suj',u=u,est='aberto' if ab else 'encerrado',desde=iso(min(p[0],q[0])),ate=None if ab else iso(b),dias=round((b-min(p[0],q[0])).total_seconds()/86400),v=[p[2],q[2]],dif_h=round(abs((p[0]-q[0]).total_seconds())/3600,1),falhas=[iso(t) for t in sorted(falha)]))
        for i,L in((1,L1),(2,L2)):est[u]['s%d'%i]=['parado',iso(L[-1][0])] if L and L[-1][3] else ['ok',None]
    for k,L in par.items():
        if not k.startswith('perda') and L[-1][3]:est[u][k]=['parado',iso(L[-1][0])]
# temperatura do módulo: cada sensor contra a mediana dos outros três
def dtm(r,i):
    o=[r.get('tm%d'%j) for j in(1,2,3,4) if j!=i];v=r.get('tm%d'%i);return None if v is None or None in o else round(v-S.median(o),2)
def movel(V,n=15):
    o=[]
    for i in range(len(V)):
        q=[x for x in V[max(0,i-n+1):i+1] if x is not None];o.append(round(S.median(q),2) if len(q)>=n//2 else None)
    return o
# o trecho mais longo fora do limite (a mediana de 15 dias diz se há desvio; o dia do começo e o do fim saem da leitura do próprio dia)
def trecho(V,ruim,L):
    g=[[ruim[0],ruim[0]]]
    for j in ruim[1:]:
        if j-g[-1][1]<=10:g[-1][1]=j
        else:g.append([j,j])
    a,b=max(g,key=lambda x:x[1]-x[0]);s=S.median([V[j] for j in range(max(0,a-14),b+1) if V[j] is not None]);f=[j for j in range(max(0,a-14),b+1) if V[j] is not None and V[j]*(1 if s>0 else -1)>L]
    return a,(f or [b])[-1]
SE={}
for u in US:
    for i in(1,2,3,4):
        V=[dtm(X[u][d],i) if d in X[u] else None for d in dias];M=movel(V);a=[x for x in M[-10:] if x is not None]
        ruim=[j for j,x in enumerate(M) if x is not None and abs(x)>5]
        if not ruim:continue
        ab=bool(a) and abs(S.median(a))>5;j0,j1=trecho(V,ruim,5)
        if ab:
            j0=len(M)-1
            while j0 and (M[j0-1] is None or abs(M[j0-1])>5):j0-=1
        elif len(ruim)<30:continue
        W.append(dict(id=f'{u}-tm{i}',tipo='desvio',g='tm',s=i,u=u,est='aberto' if ab else 'encerrado',desde=dias[j0]+'T00:00',ate=None if ab else dias[j1]+'T00:00',dias=(D.date.fromisoformat(uf if ab else dias[j1])-D.date.fromisoformat(dias[j0])).days+1,v=[M[-1] if ab else round(S.median([M[j] for j in ruim]),1)],mes=round(S.median([x for x in V[-30:] if x is not None]),1)))
        SE[f'{u}-tm{i}']=V
        if ab:est[u]['tm%d'%i]=['desvio',dias[j0]]
# irradiância no plano contra a mediana das nove
med={d:S.median([X[u][d]['poa'] for u in US if d in X[u] and X[u][d]['n']==144]) for d in dias if sum(d in X[u] and X[u][d]['n']==144 for u in US)>=8}
R={u:[round(100*(X[u][d]['poa']/med[d]-1),2) if d in med and d in X[u] and X[u][d]['n']==144 else None for d in dias] for u in US}
for u in US:
    M=movel(R[u]);ruim=[j for j,x in enumerate(M) if x is not None and abs(x)>8]
    if len(ruim)<30:continue
    ab=ruim[-1]==len(M)-1;j0,j1=trecho(R[u],ruim,8);ruim=[j for j in ruim if j0<=j<=j1];W.append(dict(id=u+'-irr',tipo='desvio',g='irr',u=u,est='aberto' if ab else 'encerrado',desde=dias[ruim[0]]+'T00:00',ate=None if ab else dias[j1]+'T00:00',dias=(D.date.fromisoformat(dias[j1])-D.date.fromisoformat(dias[ruim[0]])).days+1,v=[round(S.median([M[j] for j in ruim]),1)],pior=min(M[j] for j in ruim)));SE[u+'-irr']=R[u]
    print(u,'irradiância',dias[ruim[0]],dias[ruim[-1]],W[-1]['v'],[ (dias[j],R[u][j]) for j in range(ruim[-1]-18,ruim[-1]+3)])
# nivelamento: a diferença no plano dos módulos acompanha a altura do sol e a do plano horizontal não
import math
def corr(x,y):
    a,b=S.mean(x),S.mean(y);z=math.sqrt(sum((p-a)**2 for p in x)*sum((q-b)**2 for q in y));return sum((p-a)*(q-b) for p,q in zip(x,y))/z if z else 0
AMP={}
mg={d:S.median([X[u][d]['ghi'] for u in US if d in X[u] and X[u][d]['n']==144]) for d in med};me=sorted({d[:7] for d in dias})[-12:]
for u in US:
    a=[];h=[];dc=[]
    for m0 in me:
        q=[R[u][i] for i,d in enumerate(dias) if d[:7]==m0 and R[u][i] is not None];g=[100*(X[u][d]['ghi']/mg[d]-1) for d in dias if d[:7]==m0 and d in mg and d in X[u] and X[u][d]['n']==144]
        a.append(S.median(q));h.append(S.median(g));dc.append(-23.45*math.cos(math.radians(360/365*((int(m0[5:])-1)*30.4+25))))
    r1,r2=corr(a,dc),corr(h,dc);print(u,'nível r plano',round(r1,2),'r horizontal',round(r2,2),'amplitude',round(max(a)-min(a),1))
    AMP[u]=max(a)-min(a)
    if abs(r1)>.8 and abs(r2)<.5 and max(a)-min(a)>6:
        W.append(dict(id=u+'-nivel',tipo='nivel',g='irr',u=u,est='acompanhar',desde=me[0]+'-01T00:00',ate=None,dias=None,v=[round(min(a),1),round(max(a),1)],meses=[me[a.index(min(a))],me[a.index(max(a))]],r=round(r1,2)));SE[u+'-nivel']=[me,[round(x,2) for x in a],[round(x,2) for x in h]]
for u in US:SE[u+'-suj']=[[None if d not in X[u] or X[u][d].get(c) is None else round(X[u][d][c]/10,2) for d in dias] for c in('s1','s2')]
# dia que falta no resumo diário e existe na leitura de meia hora: entra pela mediana da meia hora
FALTA=C.defaultdict(list)
for u in US:
    for c,k in((0,'perda_suj1'),(1,'perda_suj2')):
        for i,d in enumerate(dias):
            if SE[u+'-suj'][c][i] is None:
                t0=D.datetime.fromisoformat(d);q=[x for n in range(48) if (x:=A[(u,k)].get(t0+D.timedelta(minutes=30*n))) is not None]
                if len(q)>=24:
                    SE[u+'-suj'][c][i]=round(S.median(q),2)
                    if c==0:FALTA[d].append(u)
print('dias sem resumo diário e com leitura:',{d:v for d,v in FALTA.items()})
viv=[u for u in US if not any(w['u']==u and w['g']=='suj' and w['est']=='aberto' for w in W)]
SE['viva']=[[SE[u+'-suj'][0][i] for i in range(len(dias))] for u in viv]
cob={u:round(100*sum(X[u][d]['n'] for d in dias[-30:] if d in X[u])/(144*30),1) for u in US}
r=json.load(open(RD,encoding='utf-8'));m=r['vivo']['mes'];pe=r['hist'][m]['perdas'];nd=r['vivo']['dias']
e=json.load(open(EX,encoding='utf-8'));ct={u:round(sum(x['cortado_mwh'] or 0 for x in e['corte_diario_ufv'] if x['mes']==m and x['ufv']==u)) for u in US};mt={x['ufv']:round(sum(x['razoes_mwh'].values())) for x in e['motivo_ufv'] if x['mes']==m}
o=dict(gerado_em=D.datetime.now().isoformat(timespec='minutes'),fim=iso(fim),regra=PAR,normal=round(normal,1),dias=[dias[0],len(dias)],vivas=viv,estaveis=sorted(US,key=AMP.get)[:3],achados=sorted(W,key=lambda w:(['aberto','acompanhar','encerrado'].index(w['est']),w['desde'])),estado=est,cob=cob,serie=SE,perdas=dict(mes=m,dias=nd,ok={u:pe[u][0] for u in US+['Complexo']}),motivo=dict(mes=m,corte=ct,soma={u:mt.get(u) for u in US}))
json.dump(o,open(SA,'w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'));print('maior trecho igual que voltou sozinho',round(normal,1),'dias; vivas',viv,'KB',os.path.getsize(SA)//1024)
for w in o['achados']:print({k:v for k,v in w.items() if k!='falhas'},'falhas',len(w.get('falhas',[])))
print(cob,o['perdas'])
