import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image, ImageCms

from expansion_alignment import AlignmentError, align, content_box, check_edge_structure
from expansion_mask import inspect_join, rejects, oriented, undo


class ExpansionTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)

    def finish(self, original, background, **geometry):
        src=self.root/'source.png'; raw=self.root/'raw.png'
        output=self.root/'out.png'; thumb=self.root/'thumb.png'
        original.save(src);background.save(raw)
        spec=dict(width=background.width,height=background.height,x=20,y=12,
                  sourceWidth=original.width,sourceHeight=original.height,**geometry)
        result=subprocess.run([sys.executable,'-B',str(Path(__file__).resolve().parents[1]/'scripts'/'large-expansion.py'),
            'finish',str(src),str(output),str(raw),json.dumps(spec),str(thumb)],
            capture_output=True,text=True,check=True)
        return json.loads(result.stdout),output

    def test_transparent_hole_and_partial_alpha(self):
        base=Image.new('RGBA',(90,100),(90,50,30,255))
        base.putpixel((40,40),(120,210,100,0))
        base.putpixel((51,60),(130,130,130,128))
        info,file=self.finish(base,Image.new('RGB',(150,140),(90,50,30)))
        self.assertNotIn('issue',info)
        with Image.open(file) as im:
            self.assertEqual(im.size,(150,140))
            self.assertEqual(im.getpixel((60,52)),(90,50,30,255))
            self.assertEqual(im.getpixel((71,72)),(110,90,80,255))
            self.assertEqual(im.getpixel((20,12)),base.getpixel((0,0)))

    def test_white_margin_is_opt_in_and_interior_white_survives(self):
        base=Image.new('RGBA',(100,90),(230,230,230,255))
        base.paste((230,0,0,255),(7,0,95,80))
        base.paste((255,255,255,255),(30,23,80,50))
        base.paste((0,0,0,0),(0,80,100,90))
        self.assertEqual(content_box(base,False),(0,0,100,80))
        self.assertEqual(content_box(base,True),(7,0,95,80))

    def test_blurred_exterior_is_withheld_even_if_mean_color_matches(self):
        rng=np.random.default_rng(51)
        src=np.uint8(np.clip(125+rng.normal(0,16,(384,100,3)),0,255))
        self.assertTrue(rejects(inspect_join(src,np.full_like(src,125)),384))
        self.assertFalse(rejects(inspect_join(src,src.copy()),384))

    def test_side_coordinates_round_trip_for_asymmetric_pixels(self):
        src=Image.fromarray(np.arange(24*35*3,dtype=np.uint8).reshape(24,35,3))
        for side in ('左','右','上','下'):
            self.assertTrue(np.array_equal(src,undo(oriented(src,side),side)))

    def test_unrelated_generation_is_withheld(self):
        info,file=self.finish(Image.new('RGBA',(100,90),'red'),Image.new('RGB',(160,160),'blue'))
        self.assertIn('issue',info)
        self.assertFalse(file.exists())

    def test_wrong_aspect_is_reported_before_registration(self):
        source=Image.new('RGB',(110,120),'red')
        raw=Image.new('RGB',(110,210),'blue')
        spec=dict(width=180,height=160,x=35,y=20,sourceWidth=110,sourceHeight=120)
        with self.assertRaisesRegex(AlignmentError,'底图画幅偏差过大'):
            align(source,raw,spec)

    def test_high_contrast_line_shift_before_warp_is_withheld(self):
        y,x=np.mgrid[:240,:340]
        stripe=((y-(x*.18))%64<24)
        scene=np.repeat(np.where(stripe,215,44).astype(np.uint8)[:,:,None],3,axis=2)
        source=scene[:,20:220]
        alpha=np.full(source.shape[:2],255,np.uint8)
        transform=np.float32([[1,0,20],[0,1,0]])
        check_edge_structure(source,alpha,scene,transform,(20,0),set())
        shifted=scene.copy()
        shifted[:,220:]=np.roll(shifted[:,220:],11,axis=0)
        with self.assertRaisesRegex(AlignmentError,'右侧的轮廓'):
            check_edge_structure(source,alpha,shifted,transform,(20,0),set())

    def test_unfilled_transparent_exterior_is_withheld(self):
        base=Image.new('RGB',(100,90),(0,0,0))
        background=Image.new('RGBA',(160,160),(0,0,0,0))
        background.paste(base,(20,12))
        info,file=self.finish(base,background)
        self.assertIn('issue',info)
        self.assertFalse(file.exists())

    def test_retry_keeps_approved_exterior_and_fills_failed_side(self):
        src=Image.new('RGB',(100,90),(90,50,30))
        spec=dict(width=170,height=150,x=40,y=30,sourceWidth=100,sourceHeight=90,repairSides=['左'])
        generated=Image.new('RGB',(170,150),(90,50,30))
        guide=Image.new('RGBA',(170,150),(45,85,110,255))
        guide.paste((0,0,0,0),(0,0,40,150))
        output=align(src,generated,spec,guide)
        self.assertEqual(output.getpixel((10,60)),(90,50,30,255))
        self.assertEqual(output.getpixel((155,60)),(45,85,110,255))
        self.assertEqual(output.getpixel((70,75)),(90,50,30,255))

    def test_original_pixels_and_profile_survive_large_export(self):
        raw=Image.new('RGB',(2100,135),(30,50,70))
        rng=np.random.default_rng(42)
        base=Image.new('RGB',(220,100),(30,50,70))
        base.paste(Image.fromarray(rng.integers(0,255,(80,200,3),dtype=np.uint8)),(10,10))
        raw.paste(base,(20,12))
        profile=ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
        base.info['icc_profile']=profile
        info,file=self.finish(base,raw)
        self.assertTrue(info.get('preview'))
        with Image.open(file) as im:
            self.assertEqual(im.info['icc_profile'],profile)
            self.assertTrue(np.array_equal(np.asarray(im.crop((20,12,240,112)))[:,:,:3],np.asarray(base)))


if __name__=='__main__':
    unittest.main()
