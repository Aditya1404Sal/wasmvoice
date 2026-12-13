# Stage 4: your own voice

Each numbered line is one step and its expected result. The runner covers the clicks; these steps need ears or eyes.

## Before you start

Start the page as in `docs/try/stage-1.md` ("Before you start"): the owner's own server on port 8590, with the local model copy. Use `http://127.0.0.1:8590/` on the Mac. Use Chrome with a working microphone, and have a clip of another person ready for step 4, a person whose permission you have.

## Steps

1. Click `Change voice` in the Text tool, and click `Add your voice` on the PocketTTS row. Click `Record 15 seconds`, read the text on the page aloud until it is done, give the voice a name, tick `This is my own voice, or I have the permission of the speaker.`, and click `Save the voice`. Expected: the voice is in the list; a narration with it sounds like you. The first narration takes a little longer, because PocketTTS makes the voice file first.
2. Open `Change voice` again and look at the OmniVoice row. Expected: the voice from step 1 is on that row too, because the recording held the whole text. A narration with it is closer to your voice than PocketTTS, and slower to make.
3. Click `Add your voice` on the PocketTTS row, click `Record 15 seconds`, and click stop after about 4 seconds. Expected: the form says `This clip is shorter than the text, so only PocketTTS can use it.` The voice saves with the tick and speaks with PocketTTS, and it is not on the OmniVoice row.
4. Drop a clip of another person whom you have permission for on the PocketTTS row's `Add your voice`, without typing what it says, tick, and save. Expected: it saves and speaks with PocketTTS. The same clip shows on the OmniVoice row only after you have typed its words in `What the clip says` (OmniVoice cannot clone a voice without them); with the words, a narration speaks in that voice.
5. Click `Describe a voice` on the OmniVoice row, choose Gender, Age, Pitch, Style and Accent from the lists, name it, tick, and save. Expected: a narration with it gives a voice that matches the description.
6. Reload the page, open the Text tool and click `Change voice`, then look at the browser's address bar and permission icon. Expected: the page has not asked for the microphone. It asks only after you click `Record 15 seconds`.
7. Click `Manage`. Expected: the Voices list shows each voice with its kind (`your recording` or `from a description`) and its size. A recording without a PocketTTS voice file is under 1 MB and reads `0 MB` (a known display point, fixed in stage 5).
8. In `Manage`, click `Remove` next to a voice. Expected: it is gone from the list, and the storage line changes. A book or a stored choice that used it says the voice is no longer available.
