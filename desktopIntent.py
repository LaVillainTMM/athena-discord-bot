"""Offline natural-language task routing. Plans are not authority."""

import re
import unicodedata
from dataclasses import dataclass

APPS={
    'blender':'Blender',
    'naruto storm connections':'Naruto Storm Connections',
    'naruto x boruto ultimate ninja storm connections':'Naruto Storm Connections',
    'tekken 8':'Tekken 8',
    'sparking zero':'DRAGON BALL: Sparking! ZERO',
    'dragon ball sparking zero':'DRAGON BALL: Sparking! ZERO',
    'xenoverse 2':'DRAGON BALL XENOVERSE 2',
    'dragon ball xenoverse 2':'DRAGON BALL XENOVERSE 2',
    'star wars battlefront 2':'STAR WARS Battlefront II',
    'star wars battlefront ii':'STAR WARS Battlefront II',
    'frosty mod manager':'Frosty Mod Manager',
    'calculator':'Calculator'
}

STEPS={
    'blender':(
        ('blender_inventory','Inspect existing project and reference metadata'),
        ('blender_review','Inspect scene and offer optional reference comparison'),
        ('blender_rig','Inspect existing armature and bones'),
        ('blender_animation','Create bounded bone animation in a new copy'),
        ('blender_character','Build private character reference specification (no project required)'),
        ('blender_mesh','Create new reference-bound character blockout in Blender'),
        ('blender_character_rig','Rig the generated character blockout and verify movement in a new copy'),
        ('blender_character_motion','Create and verify a reusable multi-bone animation clip'),
        ('blender_character_visual','Render a selected character frame and compare to a matched reference'),
        ('blender_character_refine','Refine generated neutral rig geometry and verify affected joints'),
        ('blender_character_iteration','Run matched-view before/after refinement with optional AI suggestions'),
        ('blender_character_animation_edit','Edit and verify existing Athena animation timing and key-pose strengths'),
        ('blender_character_motion_review','Review fixed-camera key poses and approve motion corrections'),
        ('blender_character_avatar','Export and activate verified animated desktop avatar'),
        ('blender_character_detail','Construct and verify fitted character details in a new copy'),
        ('blender_character_choreography','Compose verified animation clips with eased transitions and motion contact sheet'),
        ('blender_production','Run resumable character production with appearance review, six clips and avatar export'),
        ('blender_auto_refine','Run two bounded autonomous appearance passes with final owner review'),
        ('blender_reference_build','Construct a reference-guided character, rig, detail and matched review candidate'),
        ('blender_auto_motion','Review and refine all six production actions before approved export'),
        ('blender_fidelity','Build higher-resolution reference-driven character with two reviewed fidelity rounds'),
        ('blender_scene_task','Plan and execute simple mesh scene edits in verified copies'),
        ('blender_studio','Build studio sculpt from references with editable anatomical contours and optional AI review'),
        ('blender_atelier','Build production character from five saved references with articulated fingers and optional AI review')
    ),
    'repair':(
        ('repair_inventory','Inspect selected application project'),
        ('repair_diagnose','Diagnose Python and JSON source'),
        ('repair_candidate','Prepare reviewed exact Python, JavaScript or JSON source repair copies')
    ),
    'mods':(
        ('mods_inventory','Inspect selected ZIP packages'),
        ('mods_stage','Stage approved compatible ZIP into a new folder'),
        ('mods_frosty_audit','Audit visible Frosty game profile and pack'),
        ('mods_frosty_import','Import one approved staged fbmod through Frosty'),
        ('mods_frosty_activate','Activate one exact mod in Frosty pack'),
        ('mods_frosty_deactivate','Deactivate one exact mod in Frosty pack'),
        ('mods_frosty_undo','Undo last verified pack change in this session')
    ),
    'player2':(
        ('game_inventory','Check installed game and controllers'),
        ('game_calibrate','Run approved local Player 2 calibration and drill'),
        ('game_configure','Configure two visual states and button mappings'),
        ('game_adaptive','Run bounded adaptive Player 2 practice'),
        ('game_combat_configure','Calibrate multi-example local combat and controller sequences'),
        ('game_combat_play','Run approved independent local-versus controller session'),
        ('game_local_versus_configure','Calibrate custom versus tactics for a specific player slot'),
        ('game_local_versus_play','Play custom versus profile in next available slot'),
        ('game_local_coop_configure','Calibrate custom co-op tactics for a specific player slot'),
        ('game_local_coop_play','Play custom co-op profile in next available slot'),
        ('game_managed_inspect','Detect running local game and XInput controller availability'),
        ('game_managed_configure','Configure adaptive local gameplay and optional visual transition goals'),
        ('game_managed_play','Join adaptive local gameplay with per-pulse visual checks and reviewed learning'),
        ('game_live_calibrate','Capture game calibration features directly from the running local game'),
        ('game_recognition_audit','Diagnose live HUD/cue recognition errors without input')
    ),
    'window':(
        ('window_inspect','Inspect selected foreground application controls'),
        ('window_navigate','Select visible tabs or expand/collapse combo boxes with verified state'),
        ('window_app_task','Plan and execute verified local application view operations'),
        ('window_app_inspect','Inspect eligible local application workspace controls'),
        ('window_app_recipe','Plan ordered application view recipe with fresh inspection at every step'),
        ('window_app_recipe_status','View application project checkpoint and receipts'),
    ),
    'launch':(
        ('launch','Request launch of the discovered exact application'),
    )
}

LIMITS={
    'blender':'Character specification and a new stylized humanoid blockout can start without a project. Generated blockouts now support verified FK character rigs and reusable template motion clips. Matched-view still rendering, provisional visual comparison and bounded relative geometry refinement of neutral generated rigs are supported. Owner-approved visual refinement cycles support paired before/after stills. Verified template animations now support timing and key-pose strength revisions. Fixed-camera sampled-pose review, Euler-rate diagnostics and approved motion corrections are supported. Local four-action and six-action GLB export, an optional editable facial blend-shape rig, speech-session mouth movement, CPU-rendered body sprite fallback, and approved desktop activation are supported. Advanced facial morphs, multi-view matched-camera review, bounded detail refinement and verified template-revision recreation are supported. Construct Character Details adds approved skinned fitted jacket, collar, belt, forearm bands, boot trim, hair locks and earrings on a preserved neutral rig, followed by matched renders and the existing six-clip deployment workflow. Refine proportions on the pre-detail copy. Choreograph your animation combines verified matching clips into a separate editable Blender timeline with eased keys, fixed-camera contact sheet and motion diagnostics. Whole-character generation to exact likeness, arbitrary topology and physical cloth or hair simulation remain unimplemented. Use Refine appearance across references for the multi-view workflow, then Deploy prepared desktop avatar to resume the verified six-clip export. Restore previous desktop avatar can reactivate a verified prior package. Managed avatars adapt rendering under sustained low frame rate. Start character production connects approved compatible geometry, matched reference review, six verified clips and a separate avatar export in a resumable local workspace. Simple local unanimated mesh scenes also support approved declarative modeling plans, per-step verification, resume and optional isolated preview. Stage 2AH22 adds an opt-in studio sculpt with smooth anatomical profiles, facial relief, shaped nose and mouth, flowing hair and fabric contours, optional AI comparison and local-only review. The result remains segmented, not a guaranteed likeness. Stage 2AH25 adds a separate five-reference workflow, local reference coverage and an optional 52-bone articulated hand rig. Existing six body actions remain templates.',
    'repair':'Static diagnostics and owner-reviewed exact Python, JavaScript and JSON source repair candidates in separate copies. No automatic original overwrite, code execution or proof of application behavior.',
    'mods':'ZIP inspection and staging, bounded Frosty import, activation and deactivation through 1.0.6.3 UI Automation, with explicit approval and verified outcomes. Owner opens Install Mod dialog. Only fully exposed small lists, no automatic uninstall, no guaranteed game compatibility.',
    'player2':'Offline, permitted local use only. Configure local combat adds four calibrated states, owner-approved analog and button sequences, up to 90 seconds of local play and reviewed feedback. Separate local versus/co-op profiles add 2-6 custom visual states plus halt, right-stick controls and automatic next-slot lookup. Profiles are scoped by game, mode, owner, device and slot. Stage 2AH20 also supports foreground discovery, two fresh in-game confirmation gates, per-pulse visual re-observation and owner-approved private outcome learning. Stage 2AH23 adds guided in-game feature calibration, read-only recognition diagnostics and bounded tactical switching when a configured visual transition stagnates. Controller mapping, actual gameplay and game compatibility still require owner verification.',
    'window':'Read-only inspection and approved tab/combobox navigation; Stage 2AH21 adds bounded multi-step view tasks, view-only checkbox/radio controls, vertical scrolling, receipts and safe interruption handling. Stage 2AH24 adds exact ordered selectors for newly revealed view controls, fresh postcondition checks, read-only reconciliation, optional local result preview and explicit handoff to dedicated project workflows. Not arbitrary clicking or text entry.',
    'launch':'Launching is not proof of readiness; separate exact-target confirmation required.'
}


@dataclass(frozen=True)
class Intent:
    kind:str
    target:str|None=None


def normalize(text):
    return ' '.join(
        re.findall(
            r'[^\W_]+',
            unicodedata.normalize('NFKC',text).lower()
        )
    )


def has(s,pattern):
    return re.search(
        r'\b(?:'+pattern+r')\b',s
    ) is not None


def matching_apps(s):
    return {
        name for alias,name in APPS.items()
        if has(s,re.escape(alias))
    }


def character_goal(s):
    """Only explicit character-animation imperatives, not general unprefixed chat."""
    s=re.sub(r'^(?:hey )?athena +','',s)
    s=re.sub(r'^(?:plan )?desktop task +','',s)
    s=re.sub(r"^(?:i want you to|i would like you to|i d like you to|please) +",'',s)
    return bool(re.match(r'^(?:create|build|make|finish|complete|continue|resume|animate)\b',s)) and (
        has(s,r'desktop animation') or
        has(s,r'character') and has(s,r'animation|rig') and has(s,r'blender')
    )


def interpret(text):
    if not isinstance(text,str) or not text.strip():
        return None

    lead=re.match(
        r'^\s*(?:(?:hey\s+)?athena\b[\s,:-]+)?'
        r'(?:plan\s+)?desktop\s+task(?:[\s:,-]+|$)',
        text,re.I
    )

    explicit=lead is not None

    if not lead:
        lead=re.match(
            r"^\s*(?:hey\s+)?athena\b[\s,:-]+"
            r"(?:i want you to|i would like you to|"
            r"i['’]d like you to)\s+",
            text,re.I
        )

    if not lead:
        lead=re.match(r'^\s*(?:hey\s+)?athena\b[\s,:-]+',text,re.I)
    if not lead and not character_goal(normalize(text)):
        return None

    goal=text[lead.end():].strip() if lead else text.strip()

    if not goal or len(goal)>500 or not goal.isprintable():
        return Intent('unsupported') if explicit else None

    s=normalize(goal)

    if not explicit and not character_goal(s) and not re.match(
        r'^(?:finish|complete|create|build|make|inspect|'
        r'rig|animate|edit|render|plan|fix|repair|'
        r'diagnose|debug|configure|install|import|activate|'
        r'deactivate|stage|set up|join|play|open|start|'
        r'launch|examine|audit|undo)\b',s
    ):
        return None

    if not explicit and not (
        matching_apps(s) or has(
            s,
            r'blender|desktop animation|character reference|'
            r'program|application|app|software|mod manager|'
            r'source|mods|mod packs?|frosty|player [234]|player two|player three|player four|next available player|local co op|local multiplayer|'
            r'join the game|join me|play with me|play me|play against me|window controls|'
            r'application controls|app controls|foreground window'
        )
    ):
        return None

    if any(c in goal for c in (
        ';','|','&','`','<','>','\\','/','{','}'
    )):
        return Intent('unsupported')

    if has(
        s,
        r'do not|don t|never|stop|cancel|delete|uninstall|'
        r'download|elevate|administrator|bypass|password|'
        r'registry|powershell|cmd|shell|terminal|disable security'
    ):
        return Intent('unsupported')

    apps=matching_apps(s)
    kinds=[]

    if has(
        s,r'blender|desktop animation|character reference'
    ) and has(
        s,r'finish|complete|create|build|make|inspect|rig|animate|edit|render|plan|continue|resume'
    ):
        kinds.append('blender')

    if has(s,r'fix|repair|diagnose|debug') and has(
        s,r'program|application|app|software|mod manager|source'
    ):
        kinds.append('repair')

    if has(s,r'mods|mod packs?|frosty') and has(
        s,r'configure|install|import|activate|deactivate|stage|set up|inspect|audit|undo'
    ):
        kinds.append('mods')

    if has(
        s,r'player [234]|player two|player three|player four|next available player|local co op|local multiplayer|join the game|join me|play with me|play me|play against me'
    ):
        kinds.append('player2')

    if has(s,r'inspect|examine') and has(
        s,r'window controls|application controls|app controls|foreground window'
    ):
        kinds.append('window')

    if len(kinds)>1:
        return Intent('ambiguous')

    if kinds==['mods'] and len(apps)>1:
        apps.discard('Frosty Mod Manager')

    if len(apps)>1:
        return Intent('ambiguous')

    target=next(iter(apps),None)

    if kinds:
        kind=kinds[0]

        if kind=='blender':
            if target not in (None,'Blender'):
                return Intent('ambiguous')

            target='Blender'

        if kind=='repair' and target!='Frosty Mod Manager':
            target=None

        if kind=='player2' and target in (
            'Blender','Frosty Mod Manager','Calculator'
        ):
            return Intent('unsupported')

        return Intent(kind,target)

    m=re.fullmatch(
        r'(?:open|start|launch) (.+)',s
    )

    if m and m[1] in APPS:
        return Intent('launch',APPS[m[1]])

    return Intent('unsupported') if explicit else None


def production_request(text):
    intent=interpret(text)
    if intent is None or intent.kind!='blender': return False
    return character_goal(normalize(text))


def production_options(text):
    if not production_request(text):
        raise ValueError('Not a supported character production request')
    s=normalize(text)
    existing=has(s,r'recent projects?|existing|unfinished|partial|partially|already|continue|resume')
    numbered=has(s,r'5|five') and has(s,r'reference|references|pictures|images') and has(s,r'desktop')
    return dict(prefer_existing=existing,numbered=numbered)

def options(intent):
    if not isinstance(intent,Intent) or intent.kind not in STEPS:
        raise ValueError('No supported workflow')

    if intent.target is not None and intent.target not in APPS.values():
        raise ValueError('Unsupported application')

    if intent.kind=='launch' and not intent.target:
        raise ValueError('Application required')

    if intent.kind=='blender' and intent.target!='Blender':
        raise ValueError('Invalid Blender target')

    return STEPS[intent.kind]


def preflight(intent,discovery,active):
    options(intent)

    if not active():
        raise PermissionError('Canceled')

    status='not_selected'

    if intent.target:
        kind,_,_=discovery(intent.target)

        status=(
            'found'
            if kind in ('exe','steam','app')
            else 'not_verified'
        )

    if not active():
        raise PermissionError('Canceled')

    return status


def report(intent,status):
    choices=options(intent)

    if status not in (
        'not_selected','found','not_verified'
    ):
        raise ValueError('Invalid readiness status')

    lines=[
        'Desktop goal: '+intent.kind,
        'Application: '+(
            intent.target or 'Select during workflow'
        ),
        'Installed application: '+status.replace('_',' '),
        'No application launched or file changed by this check.',
        LIMITS[intent.kind],
        'Select ONE existing workflow:'
    ]

    lines.extend(
        str(i+1)+'. '+label
        for i,(_,label) in enumerate(choices)
    )

    return '\n'.join(lines)


def select(intent,number):
    choices=options(intent)

    if type(number) is not int or not 1<=number<=len(choices):
        raise ValueError('Invalid workflow selection')

    return choices[number-1]