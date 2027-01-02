import sys,random,base64
random.seed(1)
target=int(sys.argv[1])*1024*1024
out=open(sys.argv[2],'w'); n=0; size=0
def w(s):
    global n,size
    n+=1; l=f"#{n}={s};\n"; out.write(l); size+=len(l); return n
C="0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$"
def g(): return C[random.randrange(4)]+''.join(random.choice(C) for _ in range(21))
out.write("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nFILE_NAME('b','2027-01-01',(''),(''),'','','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n")
o=w("IFCCARTESIANPOINT((0.,0.,0.))"); ax=w(f"IFCAXIS2PLACEMENT3D(#{o},$,$)")
ctx=w(f"IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,#{ax},$)")
u1=w("IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)");u2=w("IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)");u3=w("IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)")
ua=w(f"IFCUNITASSIGNMENT((#{u1},#{u2},#{u3}))")
prj=w(f"IFCPROJECT('{g()}',$,'P',$,$,$,$,(#{ctx}),#{ua})")
def pl(x,y,z,rel=None):
    p=w(f"IFCCARTESIANPOINT(({x:.3f},{y:.3f},{z:.3f}))");a=w(f"IFCAXIS2PLACEMENT3D(#{p},$,$)")
    return w(f"IFCLOCALPLACEMENT({'#%d'%rel if rel else '$'},#{a})")
sp=pl(0,0,0)
site=w(f"IFCSITE('{g()}',$,'S',$,$,#{sp},$,$,.ELEMENT.,$,$,$,$,$)")
b=w(f"IFCBUILDING('{g()}',$,'B',$,$,#{sp},$,$,.ELEMENT.,$,$,$)")
st=[w(f"IFCBUILDINGSTOREY('{g()}',$,'L{i}',$,$,#{sp},$,$,.ELEMENT.,{i*3}.)") for i in range(10)]
w(f"IFCRELAGGREGATES('{g()}',$,$,$,#{prj},(#{site}))");w(f"IFCRELAGGREGATES('{g()}',$,$,$,#{site},(#{b}))")
w(f"IFCRELAGGREGATES('{g()}',$,$,$,#{b},({','.join('#%d'%s for s in st)}))")
mats=[w(f"IFCMATERIAL('M{i}',$,$)") for i in range(12)]
contents=[[] for _ in st]; bymat=[[] for _ in mats]; i=0
dz=None
while size<target:
    s=i%10; x=(i%100)*2.0; y=(i//100%100)*2.0
    p=pl(x,y,s*3,sp)
    if i%4==0:
        # faceted MEP-like segment: triangulated prism, 24 sides
        import math
        N=24
        pts=[(0.2*math.cos(2*math.pi*k/N),0.2*math.sin(2*math.pi*k/N),z) for z in (0,1.5) for k in range(N)]
        pl_=w("IFCCARTESIANPOINTLIST3D(("+",".join("(%.6f,%.6f,%.6f)"%q for q in pts)+"))")
        tri=[]
        for k in range(N):
            a,bb=k+1,(k+1)%N+1
            tri+= [(a,bb,bb+N),(a,bb+N,a+N)]
        fs=w(f"IFCTRIANGULATEDFACESET(#{pl_},$,.T.,("+",".join("(%d,%d,%d)"%t for t in tri)+"),$)")
        rep=w(f"IFCSHAPEREPRESENTATION(#{ctx},'Body','Tessellation',(#{fs}))"); typ="IFCFLOWSEGMENT"
    else:
        prof=w(f"IFCRECTANGLEPROFILEDEF(.AREA.,$,$,{1+random.random():.3f},0.2)");d=w("IFCDIRECTION((0.,0.,1.))")
        ex=w(f"IFCEXTRUDEDAREASOLID(#{prof},#{ax},#{d},3.)")
        rep=w(f"IFCSHAPEREPRESENTATION(#{ctx},'Body','SweptSolid',(#{ex}))"); typ="IFCWALL"
    ps=w(f"IFCPRODUCTDEFINITIONSHAPE($,$,(#{rep}))")
    if typ=="IFCWALL": e=w(f"IFCWALL('{g()}',$,'Wall {i}',$,'Basic Wall',#{p},#{ps},'{i}',$)")
    else: e=w(f"IFCFLOWSEGMENT('{g()}',$,'Pipe {i}',$,'Pipe',#{p},#{ps},'{i}')")
    props=[w(f"IFCPROPERTYSINGLEVALUE('Param {k}',$,IFCTEXT('value {i}-{k}'),$)") for k in range(12)]
    pset=w(f"IFCPROPERTYSET('{g()}',$,'Identity',$,({','.join('#%d'%q for q in props)}))")
    w(f"IFCRELDEFINESBYPROPERTIES('{g()}',$,$,$,(#{e}),#{pset})")
    q1=w("IFCQUANTITYLENGTH('Length',$,$,1.5,$)");q2=w("IFCQUANTITYAREA('NetArea',$,$,4.5,$)");q3=w("IFCQUANTITYVOLUME('NetVolume',$,$,0.9,$)")
    qs=w(f"IFCELEMENTQUANTITY('{g()}',$,'BaseQuantities',$,$,(#{q1},#{q2},#{q3}))")
    w(f"IFCRELDEFINESBYPROPERTIES('{g()}',$,$,$,(#{e}),#{qs})")
    contents[s].append(e); bymat[i%12].append(e); i+=1
for s,c in enumerate(contents): w(f"IFCRELCONTAINEDINSPATIALSTRUCTURE('{g()}',$,$,$,({','.join('#%d'%q for q in c)}),#{st[s]})")
for m,c in zip(mats,bymat): w(f"IFCRELASSOCIATESMATERIAL('{g()}',$,$,$,({','.join('#%d'%q for q in c)}),#{m})")
out.write("ENDSEC;\nEND-ISO-10303-21;\n");print("elements",i,"MB",size/1048576)
