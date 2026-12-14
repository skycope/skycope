# Sky Cope · 14 December 2026


[Performance follow-up](docs/review/performance-pass.md) · forest culling, upload memory, adaptive quality and hosting.
Start with [Next session](docs/review/next-session.md) for the release, reproduction steps, open problems and experiment order. [World quality](docs/review/world-quality.md) records the unified launch and rollback. See [README](README.md) for project setup.

## November archive · 14 Nov 2026

The following is historical context. Its task list and renderer assumptions have been superseded by the December review.

## 1. What the owner wants

The site is a live Cape Town sky over a small procedural island you explore as a tabby cat. The owner's goal, in their words over three days, in order. Quote these in every brief; they are the specification.

- "Make this site 10x more realistic, 10x more fun and magical to explore."
- "you need to magicmaxx way more than just 'oh look a lighthouse'" · "no real reason to explore right?"
- "just make it more magical - beautiful colours magical elements and style and realism - not just 'look some random low res objects to check out'" · "objects are fine though"
- "it still looks a bit flat / boring / fake"
- "some of the fireflys / new objects seemed glitchy in terms of border integrity / placement / world interaction - the way you jump over them etc. and many of the new things seemed overwhelming / too much"
- "the point isn't 'overwhelm the user with random new glitchy elements' it's 'make the world way more fun and magical to interact with'"
- "all the new objects need to blend much more seamlessly into the environment. the animals too"
- "currently its slow and low res so the worst of both world" · "drive to the absolute frontier of compute cost vs realism"
- "all the objects need major work on looking more realistic / less glitchy / more clear 'so what'. eg floating rocks, things the character glitches into and gets trapped there"
- "each object / animal needs some joyful interaction thats possible to discover"
- "the animal - object - cat interactions should be better"
- On a reference video of a lush misty garden meadow (`docs/handover/reference-meadow.jpg`): "insane reference!" · "this level of detail"
- "cat dimensions are really weird lol" (`docs/handover/owner-weird-cat.png`) · "sometimes parts of the cat go invisible lol"
- "this is your codebase, feel free to edit as you please to make it as easy and low tech debt to use as possible going forward" · "remember to commit often"

The owner's brief for YOUR session, verbatim:

- must push hard on all the threads on realism / performance / colour grading - everything started here must be completed
- qa and glitchiness must be revisited in terms of movement camera angles also vegetation
- needs to be more magic on the objects - some of them say things but nothing really happens - also the light / flash stuff could be a lot more magical
- all objects need qa (floating disconnected stuff / poor environment interactions like the boat for example in the water)
- all objects need a realism pass
- more sound design
- paring back on confusing elements
- more magical objects / details / interactions

Read that list as one sentence: fewer, better, more solid things, that look real, that answer the cat, that sound right, on a site that is fast and sharp.

Standing rules (also in the memory files, which load automatically):

- Performance first: judged by laptop fan noise and phone smoothness. Every visual gain must be paid for. State numbers.
- Everything procedural: no downloaded models, images, textures or audio. Only ask the owner to relax this if the slice (thread A3) fails on close-up plant detail, and then only for leaf and petal textures.
- Never publish Artifacts. Box cloud storage is read-only.
- Model split the owner asked for: Fable subagents research directions, Opus subagents implement, you direct.
- Sky authorised rolling releases for this website on 12 December 2026. Push tested checkpoints to `magic-round2`, then fast-forward `origin/master` for Vercel. Record the previous production SHA for rollback.
