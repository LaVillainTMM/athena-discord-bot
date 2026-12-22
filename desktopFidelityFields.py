"""Absolute, bounded design controls for opt-in fidelity construction.
These are artist parameters, not biometric measurements or texture extraction.
"""
FIELDS={
    'chin_width':(.85,1.15,1.), 'forehead_width':(.85,1.15,1.),
    'face_depth':(.90,1.10,1.), 'eye_level':(.85,1.15,1.),
    'iris_size':(.85,1.15,1.), 'mouth_height':(.80,1.20,1.),
    'nose_height':(.85,1.15,1.), 'brow_height':(.80,1.20,1.),
    'ear_size':(.85,1.15,1.), 'chest_width':(.90,1.10,1.),
    'chest_depth':(.90,1.10,1.), 'foot_length':(.90,1.10,1.),
    'hair_wave':(0.,.06,.02),
    'skin_variation':(0.,.16,.06), 'hair_variation':(0.,.30,.12),
    'cloth_variation':(0.,.22,.08), 'iris_variation':(0.,.26,.12),
    'skin_roughness':(.35,.78,.56), 'hair_roughness':(.30,.70,.50),
    'cloth_roughness':(.48,.92,.75)
}
FACE=('chin_width','forehead_width','face_depth','eye_level','iris_size',
      'mouth_height','nose_height','brow_height','ear_size','skin_variation',
      'iris_variation','skin_roughness','hair_variation','hair_roughness','hair_wave')
BODY=('chest_width','chest_depth','foot_length','cloth_variation','cloth_roughness')
VISIBLE={
    'front':FACE+BODY,
    'face':FACE,
    'back':('forehead_width','hair_wave','hair_variation','hair_roughness')+BODY,
    'left':('face_depth','nose_height','ear_size','hair_wave','hair_variation','hair_roughness',
            'chest_depth','foot_length','cloth_variation','cloth_roughness','skin_variation','skin_roughness'),
    'right':('face_depth','nose_height','ear_size','hair_wave','hair_variation','hair_roughness',
             'chest_depth','foot_length','cloth_variation','cloth_roughness','skin_variation','skin_roughness')
}
ATTRIBUTE='AthenaSurfaceColor'
