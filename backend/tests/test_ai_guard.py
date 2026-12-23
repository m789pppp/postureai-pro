from ai_guard import guard_system_prompt, red_flag_reply_prefix, PREFIX_AR, PREFIX_EN, GUARD


def test_guard_appended_once():
    s = guard_system_prompt("You are Posmoz Coach.")
    assert GUARD in s
    assert guard_system_prompt(s).count("FIXED RULES") == 1


def test_red_flag_arabic():
    msgs = [{"role": "user", "content": "عندي تنميل في دراعي الشمال وضيق في الصدر"}]
    assert red_flag_reply_prefix(msgs) == PREFIX_AR


def test_red_flag_english():
    msgs = [{"role": "user", "content": "my left arm is numb and I have chest pressure"}]
    assert red_flag_reply_prefix(msgs) == PREFIX_EN


def test_no_red_flag():
    msgs = [{"role": "user", "content": "how do I fix my neck posture at the desk?"}]
    assert red_flag_reply_prefix(msgs) == ""


def test_only_last_user_message_counts():
    msgs = [{"role": "user", "content": "numb hand"}, {"role": "assistant", "content": "..."},
            {"role": "user", "content": "what about my chair height?"}]
    assert red_flag_reply_prefix(msgs) == ""


def test_number_is_not_numbness():
    from ai_guard import red_flag_reply_prefix
    assert red_flag_reply_prefix([{"role": "user", "content": "HOW TO READ THESE NUMBERS, numbered protocols"}]) == ""
    assert red_flag_reply_prefix([{"role": "user", "content": "numbness in my fingers"}]) != ""
