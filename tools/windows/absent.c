/* Calls that only a Mac, Linux or a browser has. The code that makes them never runs on Windows, but unlike other linkers
   Microsoft's wants every name in the program to lead somewhere. Any missing name that is not here still stops the build. */
void aim_absent(void) { __builtin_trap(); }
#define ABSENT(name) __pragma(comment(linker, "/alternatename:" #name "=aim_absent"))
ABSENT(aim_web_erase) ABSENT(aim_web_find) ABSENT(aim_web_linked) ABSENT(aim_web_log) ABSENT(aim_web_now)
ABSENT(aim_web_paths) ABSENT(aim_web_random) ABSENT(aim_web_report) ABSENT(aim_web_reported) ABSENT(aim_web_sleep) ABSENT(aim_web_store) ABSENT(aim_web_take) ABSENT(aim_web_wall) ABSENT(aim_web_zone)
ABSENT(aim_web_answer) ABSENT(aim_web_close) ABSENT(aim_web_create) ABSENT(aim_web_length) ABSENT(aim_web_move) ABSENT(aim_web_open) ABSENT(aim_web_read) ABSENT(aim_web_write)
ABSENT(aim_web_ask) ABSENT(aim_web_hand) ABSENT(aim_web_job) ABSENT(aim_web_login) ABSENT(aim_web_origin) ABSENT(aim_web_replies) ABSENT(aim_web_reply) ABSENT(aim_web_show)
ABSENT(object_getIndexedIvars) ABSENT(OSAtomicAdd64Barrier)
