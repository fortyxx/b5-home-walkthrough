import bpy, math, json, os, sys
from pathlib import Path
from mathutils import Vector

ROOT=Path(__file__).resolve().parent/'output'
ROOT.mkdir(exist_ok=True)
bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
scene=bpy.context.scene
scene.unit_settings.system='METRIC';scene.unit_settings.scale_length=1
scene.render.engine='CYCLES';scene.cycles.device='CPU';scene.cycles.samples=12
scene.cycles.use_denoising=False;scene.cycles.max_bounces=4
scene.cycles.diffuse_bounces=2;scene.cycles.glossy_bounces=2
scene.render.threads_mode='FIXED';scene.render.threads=8
scene.render.resolution_x=1024;scene.render.resolution_y=768;scene.render.resolution_percentage=100
scene.render.image_settings.file_format='PNG'
scene.world.color=(0.7,0.75,0.8)
scene.world.use_nodes=True;scene.world.node_tree.nodes['Background'].inputs[0].default_value=(0.72,0.78,0.85,1)
scene.world.node_tree.nodes['Background'].inputs[1].default_value=0.40
scene.view_settings.view_transform='AgX';scene.view_settings.look='AgX - Medium High Contrast'
scene.view_settings.exposure=0.5

def mat(name,col,rough=.6,metal=0,noise=False):
    m=bpy.data.materials.new(name);m.diffuse_color=(*col,1);m.use_nodes=True
    nt=m.node_tree;bs=nt.nodes.get('Principled BSDF');bs.inputs['Base Color'].default_value=(*col,1)
    bs.inputs['Roughness'].default_value=rough;bs.inputs['Metallic'].default_value=metal
    if noise:
        tx=nt.nodes.new('ShaderNodeTexNoise');tx.inputs['Scale'].default_value=8;tx.inputs['Detail'].default_value=3
        ramp=nt.nodes.new('ShaderNodeValToRGB');ramp.color_ramp.elements[0].position=.2;ramp.color_ramp.elements[1].position=.8
        ramp.color_ramp.elements[0].color=(*(c*.78 for c in col),1);ramp.color_ramp.elements[1].color=(*(min(c*1.12,1) for c in col),1)
        nt.links.new(tx.outputs['Fac'],ramp.inputs[0]);nt.links.new(ramp.outputs[0],bs.inputs['Base Color'])
        bump=nt.nodes.new('ShaderNodeBump');bump.inputs['Strength'].default_value=.15;bump.inputs['Distance'].default_value=.025
        nt.links.new(tx.outputs['Fac'],bump.inputs['Height']);nt.links.new(bump.outputs[0],bs.inputs['Normal'])
    return m
WHITE=mat('Warm white plaster',(0.76,.75,.69),.83)
FLOOR=mat('Pale grey mineral floor',(.48,.49,.46),.45,noise=True)
CONC=mat('Exposed pale concrete',(.45,.43,.39),.82,noise=True)
CHROME=mat('Brushed steel',(.55,.59,.60),.24,.85)
BLACK=mat('Charcoal metal',(.025,.028,.025),.40,.35)
OAK=mat('Warm walnut timber',(.28,.13,.07),.43,noise=True)
SAGE=mat('Sage kitchen laminate',(.39,.46,.34),.65)
OLIVE=mat('Olive woven sofa',(.28,.32,.22),.90,noise=True)
LINEN=mat('Ivory linen',(.8,.77,.67),.93,noise=True)
BLUE=mat('Dusty blue bedding',(.32,.42,.48),.95,noise=True)
OFF=mat('Offwhite equipment jackets',(.68,.70,.65),.65)
GLASS=mat('Window clear glass',(.89,.95,.96),.05)
GLASS.node_tree.nodes['Principled BSDF'].inputs['Transmission Weight'].default_value=1
GLASS.node_tree.nodes['Principled BSDF'].inputs['IOR'].default_value=1.45
PAPER=mat('Rice paper',(.83,.76,.61),.75)
PAPER.node_tree.nodes['Principled BSDF'].inputs['Emission Color'].default_value=(1,.75,.38,1)
PAPER.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value=.18
GREEN=mat('Plant foliage',(.07,.17,.06),.8)
TERRA=mat('Terracotta',(.38,.16,.09),.8)

def coord(v):return (v[0],-v[1],v[2])
def box(name,center,size,material,bevel=0):
    bpy.ops.mesh.primitive_cube_add(size=1,location=coord(center));o=bpy.context.object;o.name=name;o.dimensions=size
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    if material:o.data.materials.append(material)
    if bevel:
        m=o.modifiers.new('soft edges','BEVEL');m.width=bevel;m.segments=3
        o.modifiers.new('weighted normals','WEIGHTED_NORMAL')
    return o
def cyl(name,center,radius,depth,material,vertices=32):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices,radius=radius,depth=depth,location=coord(center));o=bpy.context.object;o.name=name
    if material:o.data.materials.append(material)
    for f in o.data.polygons:f.use_smooth=True
    return o
def sphere(name,center,scale,material):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24,ring_count=12,radius=1,location=coord(center));o=bpy.context.object;o.name=name;o.scale=scale
    o.data.materials.append(material)
    for f in o.data.polygons:f.use_smooth=True
    return o
def rod(name,a,b,r,material):
    aa=Vector(coord(a));bb=Vector(coord(b));o=cyl(name,(0,0,0),r,(bb-aa).length,material,16)
    o.location=(aa+bb)/2;o.rotation_euler=(bb-aa).to_track_quat('Z','Y').to_euler();return o
def path(name,points,r,material):
    cu=bpy.data.curves.new(name,'CURVE');cu.dimensions='3D';cu.resolution_u=2
    sp=cu.splines.new('POLY');sp.points.add(len(points)-1)
    for q,v in zip(sp.points,points):q.co=(*coord(v),1)
    cu.bevel_depth=r;cu.resolution_u=2;cu.bevel_resolution=3
    ob=bpy.data.objects.new(name,cu);bpy.context.collection.objects.link(ob);ob.data.materials.append(material);return ob
def floor_mesh(name,poly,z,material):
    me=bpy.data.meshes.new(name);verts=[coord((x,y,z)) for x,y in poly];me.from_pydata(verts,[],[tuple(range(len(verts)))]);me.update()
    ob=bpy.data.objects.new(name,me);bpy.context.collection.objects.link(ob);ob.data.materials.append(material);return ob
def area_light(name,center,target,power,size,col=(1,.9,.76),shape='DISK',size_y=None):
    dat=bpy.data.lights.new(name,'AREA');dat.energy=power;dat.shape=shape;dat.size=size;dat.color=col
    if size_y is not None:dat.size_y=size_y
    ob=bpy.data.objects.new(name,dat);bpy.context.collection.objects.link(ob);ob.location=coord(center)
    ob.rotation_euler=(Vector(coord(target))-ob.location).to_track_quat('-Z','Y').to_euler();return ob

# Exact measured enclosed footprint. Structure openings are fixed for all views.
WW=8.349559;DD=7.070581;HH=3.30
POLY=[(0,0),(WW,0),(WW,DD),(3.100285,DD),(3.100285,5.970684),(2.649404,5.970684),(2.649404,4.920321),(0,4.920321)]
floor_mesh('Enclosed floor 52.843 m2 before retained bath walls and shaft',POLY,0,FLOOR)
floor_mesh('Balcony floor excluded from indoor area',[(0,4.9203),(2.65,4.9203),(2.65,5.97),(2.2,5.97),(2.2,7.07),(0,7.07)],-.04,FLOOR)
ceiling=floor_mesh('Exposed slab underside - height schematic 3.30m',POLY,HH,CONC)
box('Left solid wall',(-.08,2.46,HH/2),(.16,4.92,HH),WHITE)
box('Right solid wall',(WW+.08,DD/2,HH/2),(.16,DD,HH),WHITE)
box('Entry wall left',(2.20,-.08,HH/2),(4.40,.16,HH),WHITE)
box('Entry wall right',((5.50+WW)/2,-.08,HH/2),(WW-5.50,.16,HH),WHITE)
box('Entry lintel',(4.95,-.08,2.80),(1.10,.16,1.00),WHITE)
box('Front door',(4.95,-.035,1.15),(1.08,.06,2.30),OAK,.015)
rod('Entry door handle',(5.35,.015,1.0),(5.35,.015,1.18),.012,BLACK)

# Main W9a and W10 retain their original 60cm sill, not floor-to-ceiling glazing.
def facade_window(name,x1,x2,y,sill,high):
    box(name+' lower wall',((x1+x2)/2,y,.30),(x2-x1,.16,.60),WHITE)
    box(name+' upper wall',((x1+x2)/2,y,(sill+high+HH)/2),(x2-x1,.16,HH-sill-high),WHITE)
    box(name+' glass',((x1+x2)/2,y,sill+high/2),(x2-x1-.08,.014,high-.08),GLASS)
    for x in [x1+.025,(x1+x2)/2,x2-.025]: box(name+' vertical frame',(x,y-.01,sill+high/2),(.04,.08,high),WHITE)
    for z in [sill+.02,sill+high-.02]:box(name+' horizontal frame',((x1+x2)/2,y-.01,z),(x2-x1,.08,.04),WHITE)
    box(name+' sill cap',((x1+x2)/2,y-.04,sill),(x2-x1,.24,.035),WHITE)
for a,b in [(3.100285,3.92),(5.72,6.49),(8.49,WW)]:
    if b>a:box('Window wall pier',((a+b)/2,DD+.08,HH/2),(b-a,.16,HH),WHITE)
# Dimensions inferred from actual window opening positions; corrected positions remain within outer wall.
WINDOWS=[('W9a',3.25016,5.04987,DD+.08,.60,1.925),('W10',5.85003,7.85041,DD+.08,.60,1.925)]
# Fill solid strips explicitly rather than using shared inferred intervals.
for o in [o for o in bpy.data.objects if o.name.startswith('Window wall pier')]:bpy.data.objects.remove(o,do_unlink=True)
for a,b in [(3.100285,3.25016),(5.04987,5.85003),(7.85041,WW)]:box('Window wall pier',((a+b)/2,DD+.08,HH/2),(b-a,.16,HH),WHITE)
for w in WINDOWS:facade_window(*w)
box('Balcony RC pier',(2.650,6.52,HH/2),(.90,1.10,HH),CONC)
box('Balcony separating wall left',(.20,4.995,HH/2),(.40,.15,HH),WHITE)
box('Balcony separating wall right',(2.13,4.995,HH/2),(1.03,.15,HH),WHITE)
# W5 exact width 1.20m and sill 1.25m, with opening height 1.275m.
box('W5 lower wall',(1.0,4.995,.625),(1.20,.15,1.25),WHITE)
box('W5 upper wall',(1.0,4.995,2.9125),(1.20,.15,.775),WHITE)
box('W5 glass',(1.0,4.995,1.8875),(1.16,.014,1.235),GLASS)
for x in [.40,1.0,1.60]:box('W5 frame',(x,4.97,1.8875),(.035,.075,1.275),WHITE)
for z in [1.25,2.525]:box('W5 horizontal frame',(1.0,4.97,z),(1.20,.075,.035),WHITE)
# Balcony door opening at the right side of the recessed notch.
box('Balcony door side header',(2.72,5.46,2.75),(.14,1.08,1.10),WHITE)
box('Balcony door glass',(2.67,5.53,1.10),(.012,.82,2.16),GLASS)
for y in [5.10,5.95]:box('Balcony door frame',(2.68,y,1.1),(.06,.04,2.2),WHITE)
for z in [.02,2.18]:box('Balcony door frame horizontal',(2.68,5.53,z),(.06,.89,.04),WHITE)
# Balcony outdoors enclosure and railing, no invented long wall of glazing.
box('Balcony side wall',(-.08,6.0,1.65),(.16,2.16,3.30),WHITE)
box('Balcony parapet',(1.1,7.12,.5),(2.2,.12,1.0),CONC)
rod('Balcony top rail',(.05,7.06,1.08),(2.15,7.06,1.08),.025,BLACK)

# Sole retained enclosed bathroom: 2.45m width, opening on its LEFT side.
box('Bathroom left upper wall',(5.95,.74,HH/2),(.10,1.48,HH),WHITE)
box('Bathroom left lower return',(5.95,2.45,HH/2),(.10,.10,HH),WHITE)
box('Bathroom front wall',(7.15,2.50,HH/2),(2.50,.10,HH),WHITE)
box('Bathroom door',(5.95,1.94,1.20),(.055,.90,2.40),WHITE,.008)
box('Bathroom door lintel',(5.95,1.94,2.85),(.10,.92,.90),WHITE)
box('Bathroom pipe shaft',(7.849,1.325,1.65),(1.0,.51,3.3),WHITE)
rod('Bathroom door handle',(5.905,1.56,1.04),(5.905,1.73,1.04),.012,BLACK)

# Beam envelopes are design assumptions, tagged as such in deliverables.
for name,ctr,sz in [
('ASSUMED beam at window facade',(5.725,6.90,2.925),(5.25,.34,.75)),
('ASSUMED beam along left balcony line',(1.325,4.78,2.925),(2.65,.28,.75)),
('ASSUMED perimeter beam at entry',(4.175,.16,2.925),(8.35,.32,.75))]:box(name,ctr,sz,CONC)
box('MEP inferred longitudinal beam - depth provisional',(2.61,2.55,2.925),(.82,5.10,.75),CONC)
box('MEP inferred transverse beam - depth provisional',(5.685,4.905,2.925),(5.33,.41,.75),CONC)

# Furniture in true metre scale. One fixed layout shared by every camera.
# Olive low sofa along solid left wall; 2.20m length, 0.95m depth.
box('Sofa low plinth',(.675,3.0,.10),(.88,2.10,.16),BLACK,.035)
box('Sofa upholstered base',(.675,3.0,.30),(.95,2.20,.36),OLIVE,.10)
box('Sofa backrest',(.33,3.0,.58),(.26,2.20,.55),OLIVE,.10)
for y in [2.05,3.95]:box('Sofa arm',(.675,y,.49),(.95,.28,.48),OLIVE,.10)
for y in [2.48,3.14,3.70]:box('Sofa seat',(.77,y,.46),(.72,.58,.18),OLIVE,.08)
box('Sofa ivory cushion',(.44,2.50,.76),(.18,.48,.44),LINEN,.08)
box('Sofa blue cushion',(.44,3.23,.76),(.18,.43,.40),BLUE,.08)
box('Living rug',(2.13,3.0,.012),(2.1,2.3,.015),LINEN,.02)
cyl('Low round timber coffee table top',(2.1,3.0,.36),.43,.045,OAK)
cyl('Coffee table base',(2.1,3.0,.17),.18,.32,OAK)

# Desk and modular storage along top solid wall.
box('Desk 160 x 65 cm',(1.50,.475,.745),(1.60,.65,.035),OAK,.015)
for x in [.73,2.17]:
    for y in [.25,.75]:rod('Desk steel leg',(x,y,.02),(x,y,.72),.015,CHROME)
box('Monitor',(1.52,.39,1.12),(.66,.04,.40),BLACK,.01)
box('Monitor stand',(1.52,.43,.83),(.035,.03,.18),CHROME)
box('Monitor foot',(1.52,.46,.77),(.25,.15,.025),CHROME)
box('Keyboard',(1.51,.66,.78),(.40,.14,.015),WHITE,.005)
def chair(name,x,y,ang=0,material=OAK):
    # local basic chair facing negative y, transformed around its centre.
    objs=[]
    objs.append(box(name+' seat',(x,y,.46),(.44,.43,.045),material,.04))
    objs.append(box(name+' back',(x,y+.19,.73),(.44,.045,.47),material,.04))
    for dx in [-.18,.18]:
        objs.append(rod(name+' tube',(x+dx,y-.17,.025),(x+dx,y-.17,.45),.012,CHROME))
        objs.append(rod(name+' tube',(x+dx,y+.17,.025),(x+dx,y+.17,.85),.012,CHROME))
        objs.append(rod(name+' runner',(x+dx,y-.22,.025),(x+dx,y+.24,.025),.012,CHROME))
    if ang:
        from mathutils import Matrix
        rot=Matrix.Rotation(-ang,4,'Z');pivot=Vector(coord((x,y,0)))
        for o in objs:o.location=pivot+rot.to_3x3()@(o.location-pivot);o.rotation_euler.rotate(rot)
chair('Desk chair',1.45,1.12)
box('Low modular steel storage',(3.1,.35,.43),(1.20,.45,.78),OFF,.012)
for x in [2.512,3.10,3.688]:rod('Storage upright',(x,.105,.045),(x,.105,.82),.012,CHROME)
for z in [.05,.43,.82]:rod('Storage top tube',(2.512,.105,z),(3.688,.105,z),.012,CHROME)
for x in [2.60,3.20]:cyl('Storage knob',(x,.59,.44),.014,.015,BLACK)

# 100cm round dining table and light, slim chairs.
cyl('Dining 100cm round top',(4.75,3.40,.745),.50,.035,LINEN,64)
cyl('Dining pedestal',(4.75,3.40,.38),.13,.70,LINEN,48)
cyl('Dining pedestal foot',(4.75,3.40,.035),.32,.05,LINEN,48)
chair('Dining chair A',4.75,4.23,0,OAK)
chair('Dining chair B',4.75,2.57,math.pi,BLACK)

# Low freestanding service counter avoids blocking 60cm window sill.
box('Sage kitchen bank 200 x 65 cm',(4.50,5.825,.43),(2.00,.65,.84),SAGE,.015)
box('Kitchen timber worktop',(4.50,5.825,.875),(2.00,.65,.04),OAK,.012)
for x in [3.84,4.50,5.16]:
    box('Kitchen door front',(x,5.489,.44),(.64,.022,.76),SAGE,.006)
    rod('Kitchen pull',(x-.14,5.423,.75),(x+.14,5.423,.75),.008,CHROME)
box('Sink metal rim',(5.10,5.825,.901),(.45,.43,.018),CHROME,.035)
box('Sink basin dark',(5.10,5.825,.912),(.37,.34,.022),BLACK,.03)
path('Gooseneck tap',[(5.18,6.03,.91),(5.18,6.03,1.22),(5.18,5.92,1.31),(5.18,5.78,1.29),(5.18,5.75,1.14)],.013,CHROME)
box('Compact induction hob',(3.88,5.825,.905),(.40,.49,.015),BLACK,.015)
for yy in [5.70,5.94]:cyl('Hob circle',(3.88,yy,.916),.085,.002,CHROME)
box('Under counter oven',(3.88,5.477,.48),(.55,.035,.46),BLACK,.012)
rod('Oven handle',(3.65,5.447,.65),(4.10,5.447,.65),.012,CHROME)
# Refrigerator on living/entry side, outside window and HVAC service clearances.
box('Compact refrigerator',(4.025,.475,.81),(.65,.65,1.62),LINEN,.065)
box('Fridge lower division',(4.025,.808,.57),(.59,.015,.014),CHROME)
rod('Fridge handle',(4.27,.82,1.02),(4.27,.82,1.34),.012,CHROME)
# Island hood above the hob; its external connection is not approved by this model.
cyl('Compact kitchen hood',(3.88,5.825,2.28),.18,.35,CHROME)
rod('Kitchen hood exhaust concept',(3.88,5.825,2.45),(3.88,5.825,3.18),.075,OFF)

# Low bed with head on the right solid wall. Clear of the actual window facade.
box('Bed timber base 205x165cm',(7.275,5.525,.12),(2.05,1.65,.20),OAK,.03)
box('Mattress 200x160cm',(7.275,5.525,.29),(2.0,1.60,.20),LINEN,.09)
box('Soft ivory duvet',(7.075,5.525,.42),(1.65,1.60,.17),LINEN,.09)
for y in [5.12,5.93]:box('Pillow',(7.93,y,.48),(.42,.63,.17),LINEN,.07)
box('Folded dusty blue bed throw',(6.65,5.525,.52),(.44,1.60,.09),BLUE,.04)
box('Wardrobe on solid right wall',(8.00,3.45,1.20),(.60,1.30,2.40),WHITE,.012)
for y in [3.08,3.75]:rod('Wardrobe slim pull',(7.70,y,.95),(7.70,y,1.22),.008,CHROME)
cyl('Bedside low stool',(7.80,4.38,.20),.22,.40,OAK)
sphere('Small reading lamp',(7.80,4.38,.52),(.10,.10,.10),PAPER)
# Optional soft privacy curtain is drawn gathered, without adding fixed walls.
rod('Sleeping curtain track concept',(6.00,4.42,2.66),(8.20,4.42,2.66),.011,CHROME)
for j in range(13):
    x=8.06+j*.010;yy=4.42+.03*math.sin(j*math.pi/2)
    box('Gathered linen curtain',(x,yy,1.36),(.025,.045,2.56),LINEN,.008)

# Selected art objects, sparse plants, lamps: style accents, no new structural openings.
box('Living print frame',(0.025,3.0,1.65),(.035,.62,.86),OAK,.01)
box('Living print paper',(0.05,3.0,1.65),(.012,.56,.80),LINEN)
sphere('Living print orange circle',(.061,3.0,1.72),(.007,.17,.17),TERRA)
box('Abstract art on entry wall',(2.95,.023,1.55),(.64,.035,.85),OAK,.01)
box('Abstract art paper',(2.95,.048,1.55),(.58,.015,.79),LINEN)
box('Abstract art sage field',(2.88,.060,1.57),(.28,.006,.43),SAGE)
for i in range(4):box('Books on coffee',(2.1,3.03,.405+i*.025),(.28,.20,.022),WHITE if i%2 else OAK,.003)
def plant(x,y):
    cyl('Terracotta plant pot',(x,y,.18),.16,.34,TERRA)
    for i in range(7):
        a=i*2.4;tip=(x+.20*math.cos(a),y+.20*math.sin(a),.65+.1*(i%3))
        rod('Plant stem',(x,y,.30),tip,.006,GREEN)
        ob=sphere('Plant leaf',tip,(.12,.055,.19),GREEN);ob.rotation_euler[1]=.6
plant(.45,4.42);plant(5.90,6.76)

# Exposed HVAC units. Casings 75x60cm. Paths are conceptual and no structural holes are shown.
def hvac(name,x,y,z,w=.75,dep=.60,thick=.28):
    box(name+' casing',(x,y,z),(w,dep,thick),OFF,.018)
    for dx in [-w*.40,w*.40]:
        for dy in [-dep*.36,dep*.36]:
            rod(name+' hanger',(x+dx,y+dy,z+thick/2),(x+dx,y+dy,3.27),.008,CHROME)
            cyl(name+' vibration mount',(x+dx,y+dy,3.11),.022,.07,BLACK,16)
    box(name+' service panel seam',(x,y,z-thick/2-.003),(w*.86,dep*.85,.004),WHITE,.005)
hvac('ERV',3.40,4.10,2.99)
hvac('Dehumidifier',6.65,2.96,2.97,.75,.60,.30)
path('ERV indoor supply main',[(3.80,3.98,2.99),(4.12,3.98,2.99),(4.12,3.60,3.01),(3.18,3.60,3.01),(3.18,3.60,2.38),(2.04,3.60,2.38),(2.04,3.60,3.01),(.42,3.60,3.01),(.42,1.70,3.01)],.075,OFF)
path('ERV indoor supply branch',[(4.12,3.98,2.99),(4.25,4.42,2.99),(4.25,4.42,2.38),(4.25,5.35,2.38),(4.25,5.35,2.99),(4.25,6.35,2.99),(5.70,6.35,2.99)],.065,OFF)
path('ERV indoor return',[(3.8,4.24,2.99),(4.65,4.24,2.99),(4.65,4.40,2.99)],.075,OFF)
path('ERV exterior route concept OA',[(3.02,3.98,2.99),(3.15,4.44,2.99),(3.15,4.44,2.38),(3.15,5.35,2.38),(2.90,5.35,2.38)],.075,OFF)
path('ERV exterior route concept EA',[(3.02,4.22,2.99),(3.34,4.44,2.99),(3.34,4.44,2.38),(3.34,5.66,2.38),(2.90,5.66,2.38)],.075,OFF)
path('DH supply independent',[(7.03,2.96,2.97),(7.53,2.96,2.97),(7.53,4.10,2.97)],.09,OFF)
path('DH return independent',[(6.27,2.96,2.97),(5.84,2.96,2.97)],.09,OFF)
path('DH drain down wall concept',[(6.55,2.70,2.86),(6.55,2.58,2.82),(6.55,2.58,.20)],.014,OFF)
for x,y,z,w in [(.42,1.7,2.98,.32),(5.70,6.35,2.95,.32),(4.65,4.40,2.95,.32),(7.53,4.10,2.92,.36),(5.84,2.96,2.92,.36)]:
    box('HVAC terminal grille',(x,y,z),(w,.22,.08),OFF,.008)
    for k in range(5):box('Grille slot',(x-w*.35+k*w*.17,y,z-.043),(.012,.17,.004),BLACK)
# Thin visible electrical conduit, simple track and one paper pendant.
path('Ceiling electrical conduit',[(4.95,.10,3.24),(4.95,3.75,3.24),(2.0,3.75,3.24)],.008,CHROME)
rod('Dining pendant cord',(4.75,3.40,3.26),(4.75,3.40,2.45),.004,BLACK)
sphere('Dining rice paper pendant',(4.75,3.40,2.25),(.33,.33,.23),PAPER)
area_light('Paper pendant fill',(4.75,3.40,2.03),(4.75,3.40,.5),35,.5,(1,.78,.52))
box('Living track',(2.1,2.50,3.22),(.035,2.2,.04),BLACK)
for y in [1.65,2.50,3.35]:cyl('Track spotlight',(2.1,y,3.13),.035,.13,BLACK,20)

# Lighting is an illustrative daylight scenario; geographical orientation is not known.
area_light('W9a daylight',(4.15,7.27,1.65),(4.15,3.6,1.0),450,1.7,(.84,.91,1.0),'RECTANGLE',1.80)
area_light('W10 daylight',(6.85,7.27,1.65),(6.5,3.5,1.0),450,1.9,(.84,.91,1.0),'RECTANGLE',1.80)
area_light('Balcony daylight',(1.2,7.0,2.0),(2.4,3.5,1.1),400,2.0,(.85,.92,1.0))
area_light('Subtle room fill',(4.0,3.2,3.05),(3.8,3.1,0),180,4.0,(1,.94,.82))
sun_data=bpy.data.lights.new('Illustrative sun direction','SUN');sun_data.energy=1.15;sun_data.angle=.15
sun=bpy.data.objects.new('Illustrative sun direction',sun_data);bpy.context.collection.objects.link(sun);sun.rotation_euler=(math.radians(28),math.radians(-22),math.radians(-20))

CAMERAS={
    'A_entry_to_living':{'position':[4.9,.78,1.55],'target':[2.82,4.00,1.15],'lens':24,'label':'入口看客廳與陽台'},
    'B_living_to_kitchen':{'position':[1.10,1.35,1.55],'target':[4.80,5.20,1.20],'lens':27,'label':'客廳看餐廚與窗面'},
    'C_window_to_entry':{'position':[5.82,6.65,1.55],'target':[3.55,1.20,1.28],'lens':24,'label':'窗側回看入口與客廳'},
    'D_sleeping_corner':{'position':[5.60,3.30,1.55],'target':[7.10,5.60,1.18],'lens':24,'label':'低床與睡眠角落'},
}
for name,data in CAMERAS.items():
    dat=bpy.data.cameras.new(name);dat.lens=data['lens'];dat.sensor_width=36
    ob=bpy.data.objects.new(name,dat);bpy.context.collection.objects.link(ob);ob.location=coord(data['position'])
    ob.rotation_euler=(Vector(coord(data['target']))-ob.location).to_track_quat('-Z','Y').to_euler()
    dat.clip_start=.03;dat.clip_end=100

metadata={'metres':True,'footprint':POLY,'net_floor_m2':51.9228,'floor_to_slab_assumption_m':3.3,'beam_bottom_legend_m':2.55,'cameras':CAMERAS,'window_sill_main_m':.60,'window_height_main_m':1.925,'furniture':{'sofa':[.95,2.20],'dining_diameter':1.0,'desk':[1.60,.65],'bed_mattress':[2.0,1.60],'kitchen':[2.0,.65]},'mep_reference':'114.09.22 signed MEP PDF','assumptions':['Interior beam bands are inferred from MEP drawings; a conservative 2.55m underside is temporarily modelled from the section legend, not verified beam-by-beam.','Furniture and service-counter layout is proposed, not an existing plan.','Kitchen drain and exhaust require technical coordination.','Sunlight is illustrative; geographic orientation unknown.','Window positions derived from drawing scale; as-built verification required.']}
(ROOT/'scene_dimensions.json').write_text(json.dumps(metadata,ensure_ascii=False,indent=2))
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/'B5_proportional_scene.blend'))
# Export a portable geometry copy as a supporting model. Not used as a replacement for drawings.
bpy.ops.export_scene.gltf(filepath=str(ROOT/'B5_proportional_scene.glb'),export_format='GLB',export_cameras=True,export_lights=False)
chosen=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else list(CAMERAS)
if chosen==['build_only']:chosen=[]
for name in chosen:
    if name not in CAMERAS:continue
    scene.camera=bpy.data.objects[name];scene.render.filepath=str(ROOT/(name+'.png'))
    bpy.ops.render.render(write_still=True)
print('MODEL_READY',str(ROOT),flush=True)
