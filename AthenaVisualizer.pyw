import json
import math
import os
import queue
import random
import secrets
import sys
import threading
import time

from pathlib import Path
from desktopAvatar import active_avatar,avatar_root,package_info
from desktopAvatarSprites import display_mode,sprite_name
from desktopSpeechVisemes import FaceSpeech
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit


W, H = 240, 340

STATES = {
    "idle", "walk", "wave", "listening",
    "thinking", "reply", "observe",
    "execute", "appear"
}


# DESKTOP COLLISION DETECTION

def clear_area(a, b, icons, bounds):

    x = min(a[0], b[0])
    y = min(a[1], b[1])

    r = max(a[0], b[0]) + W
    d = max(a[1], b[1]) + H

    l, t, rr, dd = bounds

    return (
        l <= x and t <= y and r <= rr and d <= dd
        and all(
            r + 8 <= i[0] or x - 8 >= i[2]
            or d + 8 <= i[1] or y - 8 >= i[3]
            for i in icons
        )
    )


def free_positions(icons, bounds):

    l, t, r, b = bounds

    return [
        (x, y)
        for x in range(l, r - W + 1, 32)
        for y in range(t, b - H + 1, 32)
        if clear_area((x, y), (x, y), icons, bounds)
    ]


# REAL-TIME CHARACTER RENDERER

HTML = r'''<!doctype html>
<html>
<head>
<meta charset="utf-8">

<style>
html,body {
    margin:0;
    background:transparent;
    overflow:hidden;
    color:white;
    font:13px Segoe UI,sans-serif;
}

canvas {
    display:block;
    position:absolute;
    inset:0;
}

#message {
    position:absolute;
    top:5px;
    left:5px;
    right:5px;
    background:rgba(13,25,35,.88);
    border:1px solid #26b8b2;
    border-radius:12px;
    padding:9px;
    overflow-wrap:anywhere;
    max-height:86px;
    overflow:hidden;
}

#presence {
    position:absolute;
    z-index:1;
    top:88px;
    left:35px;
    right:35px;
    height:174px;
    display:flex;
    align-items:center;
    justify-content:center;
    animation:float 3s ease-in-out infinite;
    pointer-events:none;
}

#presence.sprite-mode {animation:none;height:224px;top:82px;}
#sprite {width:168px;height:224px;background-size:400% 200%;background-repeat:no-repeat;}
#presence[hidden], #preview[hidden], #sprite[hidden], #core[hidden] {
    display:none;
}

#core {
    width:88px;
    height:88px;
    border-radius:50%;
    position:absolute;
    border:2px solid #42d8d1;
    box-shadow:0 0 26px #20a7a8;
    background:radial-gradient(
        circle,#8fffff,#164f60 65%,transparent 70%
    );
}

#preview {
    width:100%;
    height:100%;
    object-fit:contain;
    position:relative;
    filter:drop-shadow(0 0 8px #30a9a7);
}

@keyframes float {
    50% { transform:translateY(-8px); }
}

#message, #notice {
    z-index:2;
}

#notice {
    position:absolute;
    bottom:8px;
    left:5px;
    right:5px;
    text-align:center;
    color:#f5d38b;
    text-shadow:0 1px 3px black;
}
</style>

<script type="importmap">
{
    "imports":{
        "three":"./three/build/three.module.js",
        "three/addons/":"./three/examples/jsm/"
    }
}
</script>

</head>

<body>

<div id="message">ATHENA</div>
<div id="presence">
    <div id="core"></div>
    <div id="sprite" hidden></div>
    <img id="preview" src="./preview.webp"
        onerror="this.hidden=true" alt="">
</div>

<div id="notice">Preview - 3D model not loaded</div>

<script>window.athenaSpriteConfig = /*SPRITE_CONFIG*/{};</script>
<script src="./sprite.js"></script>
<script src="./performance.js"></script>
<script>window.athenaFaceEnabled=/*FACE_CONFIG*/false;</script>
<script src="./face.js"></script>
<script>
window.athenaState = (s,text,dir) => {
    window.athenaSpriteState?.(s,dir);
    window.athenaPending = [s,text,dir];
    document.getElementById('message').textContent =
        'ATHENA - ' + (text || s);
};
</script>

<script type="module">

import * as THREE from 'three';

import {
    GLTFLoader
} from 'three/addons/loaders/GLTFLoader.js';

const msg = document.getElementById('message');
const notice = document.getElementById('notice');

let wanted = 'idle';
let wantedDirection = 0;
let mixer = null;
let active = null;
let clips = [];
let model = null;
let updateFace = null;

const names = {
    idle: 'Idle',
    walk: 'Walk',
    wave: 'Wave',
    listening: 'Listen',
    thinking: 'Think',
    reply: 'Talk',
    observe: 'Observe',
    execute: 'Execute',
    appear: 'Appear'
};


const alternates = {thinking:'Listen',observe:'Listen',execute:'Idle',appear:'Wave'};
function selectClip(state,available) {
    for (const name of [names[state],alternates[state],'Idle'].filter(Boolean)) {
        const found = available.find(c => c.name.toLowerCase() === name.toLowerCase());
        if (found) return found;
    }
    return null;
}

// ANIMATION STATE ENGINE
// Explicit weights preserve an interrupted blend instead of restarting it.
let blend = null;
const weights = new Map();

function advanceBlend(dt) {
    if (!blend) return;
    blend.elapsed = Math.min(.22, blend.elapsed + Math.max(0,dt));
    const t=blend.elapsed/.22;
    const u=t*t*(3-2*t);
    for (const [action,from] of blend.from) {
        const weight=from+(Number(action===active)-from)*u;
        weights.set(action,weight);
        action.setEffectiveWeight(weight);
    }
    if (t===1) {
        for (const action of weights.keys()) {
            if (action!==active) {
                action.stop();
                weights.delete(action);
            }
        }
        blend=null;
    }
}

function play() {
    if (!mixer) return;
    const clip=selectClip(wanted,clips);
    if (!clip) {
        notice.textContent='No matching animation clip';
        return;
    }
    const next=mixer.clipAction(clip);
    if (next===active) return;
    const one=['wave','appear'].includes(wanted)
        && ['wave','appear'].includes(clip.name.toLowerCase());
    const first=weights.size===0;
    if (!weights.has(next)) {
        next.reset().setEffectiveTimeScale(1);
        weights.set(next,first?1:0);
    } else if (next.paused) {
        next.reset().setEffectiveTimeScale(1);
    }
    next.setEffectiveWeight(weights.get(next));
    next.setLoop(one?THREE.LoopOnce:THREE.LoopRepeat,one?1:Infinity);
    next.clampWhenFinished=one;
    next.play();
    active=next;
    blend=first?null:{from:new Map(weights),elapsed:0};
}


window.athenaState = (s, text, dir) => {

    if (!Object.hasOwn(names, s)) return;

    window.athenaSpriteState?.(s,dir);
    wanted = s;
    wantedDirection = Number.isFinite(dir) ? dir : 0;

    msg.textContent = text
        ? `ATHENA · ${text}`
        : `ATHENA · ${s}`;

    play();
};


if (window.athenaPending) window.athenaState(...window.athenaPending);

// 3D LIGHTING AND MATERIALS

try {

    const renderer = new THREE.WebGLRenderer({
        alpha:true,
        antialias:true
    });

    const adaptive = Object.keys(window.athenaSpriteConfig || {}).length > 0;
    const budget = adaptive ? window.athenaRenderBudget() : null;
    let tier=0;
    renderer.setPixelRatio(
        adaptive ? Math.min(devicePixelRatio, 1) : Math.min(devicePixelRatio, 1.5)
    );

    renderer.setSize(innerWidth, innerHeight);

    let graphicsLost=false;
    renderer.setClearColor(0, 0);
    function useFallback(reason) {
        if (graphicsLost) return;
        graphicsLost=true;
        renderer.domElement.style.display="none";
        window.athena3DWalkReady=false;
        window.athenaSpriteUse?.(true);
        notice.textContent = reason;
        renderer.setAnimationLoop(null);
        renderer.dispose();
    }
    renderer.domElement.addEventListener('webglcontextlost', () =>
        useFallback("Graphics unavailable - preview"));

    renderer.outputColorSpace = THREE.SRGBColorSpace;

    renderer.toneMapping = THREE.ACESFilmicToneMapping;

    document.body.prepend(renderer.domElement);

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(
        35,
        innerWidth / innerHeight,
        .01,
        100
    );

    camera.position.set(0, 1.35, 5.3);
    camera.lookAt(0, 1.15, 0);

    scene.add(
        new THREE.HemisphereLight(
            0xffffff,
            0x8a7966,
            2
        )
    );

    const key = new THREE.DirectionalLight(
        0xffebd0,
        3
    );

    key.position.set(3, 5, 4);
    scene.add(key);

    const fill = new THREE.DirectionalLight(
        0xcceeff,
        1.6
    );

    fill.position.set(-4, 2, -3);
    scene.add(fill);


    // LOAD ATHENA'S ACTUAL CHARACTER ASSET

    new GLTFLoader().load(

        './model.glb',

        g => {

            if (graphicsLost) return;
            const root = g.scene;
            if (window.athenaFaceEnabled) updateFace=window.athenaMakeFace?.(root,window.athenaFaceEnabled===4);

            const box = new THREE.Box3()
                .setFromObject(root);

            const size = box.getSize(
                new THREE.Vector3()
            );

            const center = box.getCenter(
                new THREE.Vector3()
            );

            if (!Number.isFinite(size.y) || size.y <= 0) {
                useFallback('Invalid character dimensions - preview');
                return;
            }

            const scale = 2 / Math.max(
                size.y,
                size.x * 1.35,
                size.z
            );

            root.scale.multiplyScalar(scale);

            root.position.add(
                new THREE.Vector3(
                    -center.x * scale,
                    -box.min.y * scale,
                    -center.z * scale
                )
            );

            model = new THREE.Group();

            model.add(root);
            model.rotation.y = wantedDirection * .65;
            document.getElementById("presence").hidden = true;
            scene.add(model);

            clips = g.animations;
            window.athena3DWalkReady=clips.some(c=>c.name.toLowerCase()==="walk");
            window.athenaSpriteUse?.(false);

            mixer = new THREE.AnimationMixer(root);

            mixer.addEventListener('finished', e => {
                if (e.action === active) {
                    wanted = 'idle';
                    play();
                }
            });

            notice.textContent = clips.length
                ? ''
                : 'Model loaded — animation clips missing';

            play();
        },

        undefined,

        () => {
            useFallback('Athena_FullSystem.glb missing or invalid - preview');
        }
    );


    let last = performance.now();

    renderer.setAnimationLoop(() => {

        const now = performance.now();
        if (adaptive && now-last<30) return;

        const dt = Math.min(
            (now - last) / 1000,
            .05
        );

        last = now;

        if (mixer) {
            advanceBlend(dt);
            mixer.update(dt);
        }

        if (model) {
            const turn = wanted==="walk" ? wantedDirection*.95 : 0;
            model.rotation.y += (turn-model.rotation.y)*Math.min(1,dt*8);
        }
        if (updateFace) updateFace(wanted,now/1000,dt);
        renderer.render(scene, camera);
        if (budget && model) {
            const next=budget.sample(now,document.hidden);
            if (next>tier) {
                tier=next;
                if (tier===1) {
                    renderer.setPixelRatio(Math.min(devicePixelRatio,.75));
                    renderer.setSize(innerWidth,innerHeight);
                    notice.textContent="Reduced 3D quality";
                } else useFallback("Lightweight animation - sustained low frame rate");
            }
        }
    });

} catch (e) {

    notice.textContent =
        'WebGL 2 unavailable: ' + e.message;
}

</script>
</body>
</html>'''


def main():

    import win32gui
    import comtypes

    from PySide6.QtCore import Qt, QTimer, QUrl
    from PySide6.QtGui import QColor, QCursor
    from PySide6.QtWidgets import QApplication
    from PySide6.QtWebEngineWidgets import QWebEngineView

    from PySide6.QtWebEngineCore import (
        QWebEnginePage,
        QWebEngineProfile,
        QWebEngineUrlRequestInterceptor
    )

    app = QApplication(sys.argv)

    folder = Path(__file__).resolve().parent

    model = (
        folder / "assets" / "athena"
        / "Athena_FullSystem.glb"
    )

    managed = active_avatar(avatar_root())
    sprite_config={}
    face_enabled=False
    lite=display_mode(avatar_root())=='lightweight'
    if managed is not None:
        try:
            receipt=package_info(managed.parent)
            sprite_config=receipt.get('sprites',{})
            face_enabled=receipt['version'] if receipt['version'] in (3,4) else False
            model=managed
        except Exception:
            managed=None
    html=HTML.replace('/*SPRITE_CONFIG*/{}',json.dumps(sprite_config,separators=(',',':')))
    html=html.replace('/*FACE_CONFIG*/false',json.dumps(face_enabled))
    if lite:
        start=html.index('<script type="module">')
        end=html.index('</script>',start)+len('</script>')
        html=html[:start]+html[end:]
        html=html.replace('Preview - 3D model not loaded','Lightweight preview')

    three = (
        Path(os.environ["LOCALAPPDATA"])
        / "AthenaVisualizer"
        / "node_modules"
        / "three"
    ).resolve()

    prefix = "/" + secrets.token_urlsafe(24) + "/"


    # PRIVATE LOCAL ASSET SERVER

    class Handler(BaseHTTPRequestHandler):

        def log_message(self, *args):
            pass

        def do_GET(self):

            path = urlsplit(self.path).path

            if path == prefix:

                data = html.encode()
                mime = "text/html; charset=utf-8"

            else:

                if path == prefix + "model.glb":

                    p = model
                    mime = "model/gltf-binary"

                elif path == prefix + "preview.webp":

                    p = model.with_name("Athena_Preview.webp")

                    mime = "image/webp"

                elif path == prefix + "face.js":
                    p=folder/"assets"/"athena"/"avatarFace.js"
                    mime="text/javascript"

                elif path == prefix + "performance.js":
                    p=folder/"assets"/"athena"/"avatarPerformance.js"
                    mime="text/javascript"

                elif path == prefix + "sprite.js":
                    p=folder/"assets"/"athena"/"avatarSprites.js"
                    mime="text/javascript"

                elif path.startswith(prefix + "sprite/"):
                    label=path[len(prefix+"sprite/"):].removesuffix(".webp")
                    if label not in sprite_config or path!=prefix+"sprite/"+label+".webp":
                        self.send_error(404)
                        return
                    p=model.with_name(sprite_name(label))
                    mime="image/webp"

                elif path.startswith(prefix + "three/") and not lite:

                    p = (
                        three / path[len(prefix + "three/"):]
                    ).resolve()

                    mime = "text/javascript"

                    if (
                        not p.is_relative_to(three)
                        or p.suffix != ".js"
                    ):
                        self.send_error(404)
                        return

                else:

                    self.send_error(404)
                    return

                if (
                    not p.is_file()
                    or p.stat().st_size > 100 * 1024 * 1024
                ):
                    self.send_error(404)
                    return

                data = p.read_bytes()

            self.send_response(200)

            self.send_header(
                "Content-Type",
                mime
            )

            self.send_header(
                "Cache-Control",
                "no-store"
            )

            self.send_header(
                "Content-Security-Policy",
                "default-src 'none'; "
                "script-src 'self' 'unsafe-inline'; "
                "style-src 'unsafe-inline'; "
                "connect-src 'self'; "
                "img-src 'self' blob: data:; "
                "worker-src blob:;"
            )

            self.send_header(
                "Content-Length",
                str(len(data))
            )

            self.end_headers()
            self.wfile.write(data)


    server = ThreadingHTTPServer(
        ("127.0.0.1", 0),
        Handler
    )

    threading.Thread(
        target=server.serve_forever,
        daemon=True
    ).start()

    origin = (
        "http://127.0.0.1:"
        + str(server.server_port)
        + prefix
    )


    class LocalOnly(QWebEngineUrlRequestInterceptor):

        def interceptRequest(self, info):

            url = info.requestUrl().toString()

            if not (
                url.startswith(origin)
                or url.startswith((
                    "blob:" + origin.split(prefix)[0] + "/",
                    "data:"
                ))
            ):
                info.block(True)


    # TRANSPARENT WINDOWS OVERLAY

    view = QWebEngineView()

    profile = QWebEngineProfile(view)

    guard = LocalOnly(profile)

    profile.setUrlRequestInterceptor(guard)

    page = QWebEnginePage(profile, view)

    view.setPage(page)

    page.setBackgroundColor(
        QColor(0, 0, 0, 0)
    )

    view.setWindowFlags(
        Qt.FramelessWindowHint
        | Qt.Tool
        | Qt.WindowStaysOnTopHint
        | Qt.WindowTransparentForInput
        | Qt.WindowDoesNotAcceptFocus
    )

    view.setAttribute(
        Qt.WA_TranslucentBackground
    )

    view.setAttribute(
        Qt.WA_ShowWithoutActivating
    )

    view.resize(W, H)

    view.load(QUrl(origin))

    commands = queue.Queue()

    samples = queue.Queue(maxsize=1)


    # PRIVATE DESKTOP COMMAND BRIDGE

    def read_commands():

        try:

            for line in sys.stdin:

                if len(line) > 4096:
                    continue

                try:
                    commands.put(json.loads(line))

                except ValueError:
                    pass

        finally:

            commands.put({"cmd": "shutdown"})


    # READ WINDOWS EXPLORER ICON POSITIONS

    def desktop_icons():

        handles = []

        def collect(hwnd, _):

            if win32gui.GetClassName(hwnd) in (
                "Progman", "WorkerW"
            ):

                child = win32gui.FindWindowEx(
                    hwnd,
                    0,
                    "SHELLDLL_DefView",
                    None
                )

                if child:

                    lv = win32gui.FindWindowEx(
                        child,
                        0,
                        "SysListView32",
                        None
                    )

                    if lv and win32gui.IsWindowVisible(lv):
                        handles.append(lv)

            return True

        win32gui.EnumWindows(collect, None)

        if not handles:
            return None

        from pywinauto import Desktop

        from pywinauto.controls.common_controls import (
            ListViewWrapper
        )

        lv = handles[0]

        count = ListViewWrapper(lv).item_count()

        if count > 500:
            return None

        items = Desktop(
            backend="uia"
        ).window(
            handle=lv
        ).descendants(
            control_type="ListItem"
        )

        if len(items) != count:
            return None

        rects = []

        for item in items:

            r = item.rectangle()

            if r.right <= r.left or r.bottom <= r.top:
                return None

            rects.append((
                r.left, r.top,
                r.right, r.bottom
            ))

        return rects


    def scan():

        comtypes.CoInitialize()

        try:

            while True:

                try:
                    value = desktop_icons()

                except Exception:
                    value = None

                try:
                    samples.get_nowait()

                except queue.Empty:
                    pass

                samples.put((
                    time.monotonic(),
                    value
                ))

                time.sleep(3)

        finally:

            comtypes.CoUninitialize()


    threading.Thread(
        target=read_commands,
        daemon=True
    ).start()

    threading.Thread(
        target=scan,
        daemon=True
    ).start()


    # AUTONOMOUS CHARACTER BEHAVIOR

    icons = None
    sample_at = 0
    pos = None
    target = None
    requested = "appear"
    text = ""
    expires = 0

    last = None
    direction = 0
    next_walk = 0
    walk_ready = False
    checked_at = 0
    speech=FaceSpeech()
    last_speech=None

    def mark_walk(value):
        nonlocal walk_ready
        walk_ready = value is True

    def tick():

        nonlocal icons, sample_at, pos, target
        nonlocal requested, text, expires
        nonlocal last, direction, next_walk, checked_at
        nonlocal last_speech

        while not commands.empty():

            c = commands.get_nowait()

            if not isinstance(c, dict):
                continue

            if c.get("cmd") == "shutdown":

                app.quit()
                return

            if c.get("cmd") == "speech":
                speech.apply(c,time.monotonic())

            if c.get("cmd") == "summon":

                view.hide()

                pos = None
                target = None
                requested = "appear"
                expires = 0
                text = ""

            if (
                c.get("cmd") == "state"
                and c.get("state") in STATES
            ):

                requested = c["state"]
                text = str(c.get("text", ""))[:180]
                target = None

                expires = (
                    time.monotonic()
                    + (8 if requested == "reply" else 3)
                    if requested in ("reply", "wave", "appear")
                    else 0
                )

        try:

            sample_at, icons = samples.get_nowait()

        except queue.Empty:

            pass

        now = time.monotonic()

        speech_key,speech_frame=speech.snapshot(now)
        speech_active=speech_frame['active']
        if speech_key!=last_speech:
            page.runJavaScript('window.athenaFaceSpeech?.('+json.dumps(speech_frame)+')')
            last_speech=speech_key

        if requested=='reply' and speech_active and expires and now>=expires:
            expires=now+.5

        if expires and now >= expires:

            requested = "idle"
            text = ""
            expires = 0

        try:

            desktop = win32gui.GetClassName(
                win32gui.GetForegroundWindow()
            ) in (
                "Progman",
                "WorkerW",
                "SHELLDLL_DefView",
                "SysListView32"
            )

        except Exception:

            desktop = False

        fresh = icons is not None and now - sample_at <= 8

        if sprite_config and now-checked_at>=.5:
            checked_at=now
            page.runJavaScript('window.athenaWalkReady?.() === true',mark_walk)
        can_walk = desktop and fresh and (
            (managed is None and not lite) or ('Walk' in sprite_config and walk_ready))

        if not can_walk:
            target = None

        screen = app.primaryScreen()

        g = screen.availableGeometry()

        ratio = screen.devicePixelRatio()

        bounds = (
            g.left(),
            g.top(),
            g.left() + g.width(),
            g.top() + g.height()
        )

        rects = [
            tuple(v / ratio for v in r)
            for r in (icons if fresh else [])
        ]


        # FIND UNOCCUPIED DESKTOP SPACE

        if pos is None or not clear_area(
            pos, pos, rects, bounds
        ):

            target = None

            spots = free_positions(
                rects,
                bounds
            )

            if not spots or not fresh:

                pos = (
                    max(bounds[0], bounds[2]-W-16),
                    max(bounds[1], bounds[3]-H-16)
                )

                can_walk = False

            else:

                cursor = QCursor.pos()

                pos = min(
                    spots,
                    key=lambda p: (
                        (p[0]+W/2-cursor.x())**2
                        + (p[1]+H/2-cursor.y())**2
                    )
                )


        # CHOOSE A SAFE MOVEMENT PATH

        if (
            can_walk
            and requested == "idle"
            and target is None
            and now >= next_walk
        ):

            candidates = [
                (pos[0] + x, pos[1] + y)
                for x, y in (
                    (128, 0), (-128, 0),
                    (0, 128), (0, -128)
                )
                if managed is None or y==0
            ]

            candidates = [
                p for p in candidates
                if clear_area(pos, p, rects, bounds)
            ]

            target = (
                random.choice(candidates)
                if candidates else None
            )

            next_walk = now + 7

        state = requested

        if target is not None and requested == "idle":

            if not clear_area(pos, target, rects, bounds):

                target = None

            else:

                dx = target[0] - pos[0]
                dy = target[1] - pos[1]

                dist = math.hypot(dx, dy)

                step=2.4 if managed is not None else 4
                if dist <= step:

                    pos = target
                    target = None

                else:

                    pos = (
                        pos[0] + dx * step / dist,
                        pos[1] + dy * step / dist
                    )

                    state = "walk"

                    direction = (
                        1 if dx > 0
                        else -1 if dx < 0
                        else 0
                    )

        view.move(
            round(pos[0]),
            round(pos[1])
        )

        if not view.isVisible():
            view.show()

        if requested == "appear" and not expires:

            expires = now + 3

        current = (
            state,
            text,
            direction
        )

        if current != last:

            page.runJavaScript(
                "window.athenaState?.(..."
                + json.dumps(current)
                + ")"
            )

            last = current


    def loaded(ok):

        nonlocal last,walk_ready,last_speech

        last_speech=None
        last = None
        walk_ready=False


    view.loadFinished.connect(loaded)

    timer = QTimer()

    timer.timeout.connect(tick)

    timer.start(50)

    app.exec()

    server.shutdown()


if __name__ == "__main__":

    main()
