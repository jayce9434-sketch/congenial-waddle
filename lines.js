// Vorm - the mimic's voicelines. To add more, drop the .mp3 next to index.html and add a row.
// tags say when a line fits:
//   greet, ack (agreeing), yes, no, confused, question (answering a question), deny (accused of being the mimic),
//   accuse (pointing at someone else), lure, follow (catching up), lost, notice (saw something),
//   annoyed, rude (answer to an insult), prank, random (a joke/meme that has nothing to do with anything: the tell)
// expect says what it waits to hear back after saying it (so the conversation can carry on):
//   guess (it has something to tell you), invite (yes or no?), talk, greet, where, notice, asked, accuse
(function (V) {
  'use strict';
  V.MIMIC_LINES = [
    // hellos and small talk
    { id: 'hello', file: 'Hello.mp3', text: 'Hello', tags: ['greet'], expect: 'greet' },
    { id: 'hey', file: 'Hey.mp3', text: 'Hey', tags: ['greet'], expect: 'greet' },
    { id: 'lets_talk', file: 'Lets_talk.mp3', text: "Let's talk", tags: ['greet', 'lure'], expect: 'talk' },
    { id: 'so_guess_what', file: 'so_guess_what.mp3', text: 'So guess what', tags: ['chat'], expect: 'guess' },
    { id: 'thats_crazy', file: 'Thats_crazy.mp3', text: "That's crazy", tags: ['ack', 'reaction'] },
    { id: 'im_fine', file: 'Im_fine.mp3', text: "I'm fine", tags: ['fine'] },
    // short answers
    { id: 'oh', file: 'oh.mp3', text: 'oh', tags: ['greet', 'confused', 'ack', 'notice'] },
    { id: 'yeah', file: 'Yeah.mp3', text: 'Yeah', tags: ['ack', 'yes'] },
    { id: 'yes', file: 'Yes.mp3', text: 'Yes', tags: ['ack', 'yes'] },
    { id: 'okay', file: 'okay.mp3', text: 'okay', tags: ['ack', 'command'] },
    { id: 'alright', file: 'Alright.mp3', text: 'Alright', tags: ['ack', 'command'] },
    { id: 'no', file: 'No.mp3', text: 'No', tags: ['no', 'deny'] },
    { id: 'nah', file: 'Nah.mp3', text: 'Nah', tags: ['no'] },
    { id: 'what', file: 'What.mp3', text: 'What?', tags: ['confused', 'question', 'stare', 'name'], expect: 'asked' },
    { id: 'why', file: 'Why.mp3', text: 'Why?', tags: ['annoyed'] },
    { id: 'i_know', file: 'I_know.mp3', text: 'I know', tags: ['ack', 'question', 'deny'] },
    { id: 'i_dont_know', file: 'i_dont_know.mp3', text: "I don't know", tags: ['question', 'confused'] },
    { id: 'i_forgot', file: 'i_forgot.mp3', text: 'I forgot', tags: ['question', 'confused', 'identity'] },
    { id: 'what_do_you_mean', file: 'What_do_you_mean.mp3', text: 'What do you mean?', tags: ['confused'] },
    { id: 'i_cant_answer_that', file: 'i_cant_answer_that.mp3', text: "I can't answer that", tags: ['dodge'] },
    // being accused, poked, told off
    { id: 'not_mimic', file: 'Im_not_a_mimic.mp3', text: "I'm not a mimic", tags: ['deny'] },
    { id: 'one_of_us', file: 'I_think_one_of_us_might_be_the_mimic.mp3', text: 'I think one of us might be the mimic', tags: ['accuse', 'deny'], expect: 'accuse' },
    { id: 'what_did_i_do', file: 'What_did_i_do.mp3', text: 'What did I do?', tags: ['annoyed', 'deny'] },
    { id: 'i_dont_want_to', file: 'I_dont_want_to.mp3', text: "I don't want to", tags: ['annoyed', 'refuse'] },
    { id: 'shut_up', file: 'Shut_up.mp3', text: 'Shut up', tags: ['annoyed', 'rude'] },
    { id: 'i_hate_you', file: 'I_hate_you.mp3', text: 'I hate you', tags: ['rude', 'annoyed'] },
    // moving around with the group
    { id: 'what_is_that', file: 'What_is_that.mp3', text: 'What is that?', tags: ['notice'], expect: 'notice' },
    { id: 'wait_for_me', file: 'Wait_for_me_guys.mp3', text: 'Wait for me guys', tags: ['follow'] },
    { id: 'hold_on', file: 'Hold_on.mp3', text: 'Hold on', tags: ['wait'] },
    { id: 'im_coming', file: 'Im_coming.mp3', text: "I'm coming", tags: ['follow'] },
    { id: 'where_are_you', file: 'Where_are_you.mp3', text: 'Where are you?', tags: ['lost'], expect: 'where' },
    { id: 'come_here', file: 'Come_here.mp3', text: 'Come here', tags: ['lure', 'answer_where'] },
    { id: 'why_running', file: 'Why_are_you_running.mp3', text: 'Why are you running?', tags: ['chase'] },
    { id: 'pranked', file: 'Pranked_got_you_bro.mp3', text: 'Pranked, got you bro', tags: ['prank'] },
    // jokes and memes: nothing to do with anything, which is how you can tell
    { id: 'rory', file: 'Rory.mp3', text: 'Rory', tags: ['random'] },
    { id: 'pickle', file: 'We_have_come_for_your_pickle.mp3', text: 'We have come for your pickle', tags: ['random'] },
    { id: 'le_gilla', file: 'Me_when_le_gilla_with_the_bois.mp3', text: 'Me when le gilla with the bois', tags: ['random'] },
    { id: 'claudes_plan', file: 'Claudes_plan.mp3', text: "Claude's plan", tags: ['random'] },
    { id: 'i_cant_code', file: 'i_cant_code_shi_on_my_own.mp3', text: "I can't code shi on my own", tags: ['random'] },
    { id: 'wanna_hop', file: 'Wanna_hop_on_gilla_or_lethal_ape_after_this.mp3', text: 'Wanna hop on gilla or lethal ape after this?', tags: ['invite'], expect: 'invite' },
  ];
})(globalThis.V || (globalThis.V = {}));
