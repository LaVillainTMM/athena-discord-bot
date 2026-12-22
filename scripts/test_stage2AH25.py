import hashlib,math,tempfile,unittest

from collections import Counter
from pathlib import Path
from PIL import Image

import desktopAtelier as atelier
import desktopCharacter as character
import desktopCharacterRig as rig
import desktopFidelityBuild as fidelity
import desktopMesh as mesh

from desktopIntent import Intent,select

class AtelierTests(unittest.TestCase):

    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.active=lambda:True
        self.paths=[]

        for i,v in enumerate(
            ('front','side','back','face','detail')
        ):
            p=self.root/(str(i+1)+'.png')
            Image.new('RGB',(96,120),(i*30,40,50)).save(p)
            self.paths.append((p,v))

        self.spec=character.draft(
            character.inspect_references(self.paths,self.active)[0]
        )

    def test_plan_schema(self):
        old=fidelity.initial(self.spec,studio=True)
        p=fidelity.initial(self.spec,studio=True,atelier=True)

        self.assertEqual(set(p)-set(old),set(atelier.FIELDS))
        self.assertEqual(mesh.parse_plan(mesh.plan_text(p)),p)

        for v in (0.,2.,float('nan'),True):
            with self.assertRaises(ValueError):
                mesh.checked_plan(dict(p,palm_width=v))

        with self.assertRaises(ValueError):
            mesh.checked_plan(dict(old,palm_width=1.))

        with self.assertRaises(ValueError):
            fidelity.initial(self.spec,atelier=True)

    def test_closed_mesh_and_mirrored_geometry(self):
        values=(.9,1.1,1.)

        left,faces=atelier.hand_mesh(values,'L')
        right,other=atelier.hand_mesh(values,'R')

        self.assertEqual(faces,other)
        self.assertEqual([(-x,y,z) for x,y,z in left],right)

        edges=Counter(
            tuple(sorted((f[i],f[(i+1)%len(f)])))
            for f in faces for i in range(len(f))
        )

        self.assertEqual(set(edges.values()),{2})

        adjacent={i:set() for i in range(len(left))}

        for a,b in edges:
            adjacent[a].add(b)
            adjacent[b].add(a)

        seen=set()
        pending=[0]

        while pending:
            a=pending.pop()

            if a not in seen:
                seen.add(a)
                pending.extend(adjacent[a]-seen)

        self.assertEqual(len(seen),len(left))

    def test_weights_and_bone_segments(self):
        for s in ('L','R'):
            vertices,_=atelier.hand_mesh((1.,1.,1.),s)
            valid=set(atelier.names(s))|{'hand.'+s}
            used=set()

            for x,y,z in vertices:
                weights=atelier.weights(x,z,(1.,1.,1.),s)
                used.update(weights)

                self.assertLessEqual(len(weights),3)
                self.assertTrue(set(weights)<=valid)
                self.assertAlmostEqual(sum(weights.values()),1.)
                self.assertTrue(all(v>0 for v in weights.values()))

            segments=list(atelier.segments((1.,1.,1.),s))

            for n,a,b in segments:
                x,y,z=[(u+v)/2 for u,v in zip(a,b)]

                self.assertIn(
                    n,atelier.weights(x,z,(1.,1.,1.),s)
                )

                used.update(
                    atelier.weights(x,z,(1.,1.,1.),s)
                )

            self.assertEqual(used,valid)
            self.assertEqual(len(segments),15)

            self.assertTrue(all(
                math.dist(a,b)>.003 for n,a,b in segments
            ))

    def test_skeleton_selection(self):
        self.assertEqual(len(rig.PARENTS),22)
        self.assertEqual(len(rig.ATELIER_PARENTS),52)

        self.assertEqual(
            len(rig.targets('Hand.L',rig.ATELIER_PARENTS)),16
        )

        self.assertEqual(
            rig.targets('Hand.L',rig.PARENTS),('hand.L',)
        )

        self.assertEqual(
            len(rig.probes_for(rig.ATELIER_PARENTS)),17
        )

        with self.assertRaises(ValueError):
            rig.parents_for(set(rig.PARENTS)|{'unknown'})

        self.assertEqual(
            select(Intent('blender','Blender'),24)[0],
            'blender_atelier'
        )

    def test_reference_binding(self):
        paths=[p for p,v in self.paths]

        refs,images=mesh.bind_references(
            self.spec,paths,self.active
        )

        result=atelier.reference_sheet(
            self.root,refs,images
        )

        self.assertEqual(result['missing'],[])

        self.assertEqual(
            hashlib.sha256(
                Path(result['path']).read_bytes()
            ).hexdigest(),
            result['sha256']
        )

        with self.assertRaises(ValueError):
            atelier.reference_sheet(
                self.root,refs[:-1],images
            )

        with self.assertRaises(ValueError):
            atelier.reference_sheet(
                self.root,refs,dict(images,R1=b'tampered')
            )

if __name__=='__main__':
    unittest.main()
