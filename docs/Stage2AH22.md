# Stage 2AH22 — Studio reference-driven character production

Additive studio mode for the authenticated Athena Desktop app. Prior character production, scene editing, avatar, gaming (including Stage 2AH20), application task (2AH21), and other workflows remain intact. No Full System mode required.

## Start

1. Open Athena Desktop with a still-authorized owner device. If necessary, use `Character reference setup` to save the original reference specification. Select the actual five numbered images; label their real visible viewpoints (front, side, back, face, detail/other), not arbitrary guesses. A front view is required. Side views need left/right camera choices. Detail/other images are packed into a local gallery but do not receive a fixed-camera comparison.
2. Type `Build studio character from references` (aliases: `Build studio character`, `Sculpt character from references`). The new choice is also Blender workflow 23. Select all exact saved originals and the installed Blender executable, if not discovered.
3. Choose whether to include the advanced facial rig at export. Select an output parent. Review/adjust all initial geometry and material fields. They are artist parameters, not anatomical measurements. Keep the defaults if unsure. Optionally select fitted jacket, collar, belt, cuffs, boots, layered hair locks or earrings and editable trim/metal colors.
4. Choose optional AI reference comparison: Yes authorizes up to three matched reference/render requests per eligible view (two reconstruction rounds followed by a final review). No performs fully local geometry construction and camera comparison without sending reference/render images to the model. Existing account verification still uses the authenticated service. Approve the local construction.
5. Athena saves separate verified `.blend` candidates, packed image previews, rendered comparison sheets, `FidelityReview.json`, and `Production.json`. Review the geometry and comparisons. Accept the appearance only if satisfactory. Use `Resume character production` with the exact checkpoint after interruption.
6. Separately approve animation. Choose motion review or the existing verified six-template-clip export. The optional advanced facial rig is available. Activate the new avatar only through the existing separate approval. Existing avatar, original Blender projects and reference files are not overwritten.

## Geometry

- Opt-in 64-segment/32-ring spheres and smooth shape-preserving interpolated 64-segment torso/head loft profiles.
- 11 additional optional bounded fields: cheek/brow relief, chin projection, socket depth, nose bridge, cupid's-bow shape, waist curvature, fabric folds, limb taper, hair flow and hair ridges. Sculpting the face changes the geometry; the parameters are not biometric measurements. Signed hair flow and chin projection are validated. Existing fields and modes are unchanged.
- Contour limbs, flatten foot soles, shape the nose and mouth and adjust hair flow/locks while preserving compatible armature anchors. Each constructed mesh must be closed, connected, nondegenerate and independently reopened with an identical geometry/material/reference manifest. This verifies individual parts, not whole-body seamless topology or freedom from inter-part collisions.
- Fitted jacket now fits the denser torso rings. Other selected supported details preserve base geometry and weight attachment; their fit is subject to visual review.
- Existing 22-bone skeleton, seven movement probes, synthetic editable vertex colors, existing six template animations, optional face shape keys and production checkpoints remain supported.

## Validation

Run `python -B -m unittest discover -s scripts -p 'test_stage2AH*.py'` and backend knowledge tests. Optional real Blender test: `python -B scripts/stage2AH22_blender_smoke.py --blender "C:\path\to\blender.exe"`. It uses a synthetic colored reference in a temporary folder, checks local-only production, fitted clothing/hair, real Blender rig/idle action and advanced face keys, and deletes only its own temporary test directory. It does not contact the cloud, use actual reference images, or activate an avatar.

Studio is still a stylized, segmented procedural humanoid. It does not create a photorealistic or exact-likeness unified model, arbitrary custom hairstyle/clothing meshes, independently articulated fingers, or imported textures. Existing avatar export is not evidence a specific real model will meet the visual or motion requirements. The owner's reference comparisons and approval are mandatory.

## Stage 2AH22A — Blender animation compatibility correction

The original Stage 2AH22 installer rolled back after Blender 5.3 rejected idle clip creation. Its subprocess error was suppressed, so the exact exception was not available. Blender 5.0 removed the legacy Action F-Curve API used in Athena's animation adapters (see https://developer.blender.org/docs/release_notes/5.0/python_api/). The replacement checks the exact bound Object action slot, single layer, single keyframe strip and sole channelbag, and explicitly restores the correct slot after verification. Legacy Blender versions without action slots retain their existing behavior. The same helper is used for clip creation/inspection, animation revision, choreography and avatar export action binding. Unsupported multi-slot or layered actions are rejected, not silently simplified.

The corrected patch includes the complete Stage 2AH22 studio upgrade plus the compatibility correction. Apply it directly to the verified Stage 2AH21 baseline after rollback. The real smoke test first verifies keyframe creation, curve access, action rebinding and evaluated interpolation on a synthetic empty object. It then runs the existing local Studio character production and idle/face verification. On a smoke-test animation adapter failure, it prints the last 8 KiB of the local Blender diagnostic output; ordinary desktop operations continue to suppress subprocess output. No real reference files or private projects are used by this test.

Compatibility was tested with real Blender 4.3.2 and slotted-action contract tests. The installed Windows Blender 5.3 must pass the real smoke test; no claim of verified execution on that version is made in advance.
