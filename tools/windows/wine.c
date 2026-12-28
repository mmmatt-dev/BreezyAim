/* What Microsoft's C runtime has and MinGW's lacks. Only for the Linux build that runs in Wine. */
int _fltused = 0x9875;

/* Touch each new page of the stack in order. The size is in rax, and every register is kept. */
__asm__(".globl __chkstk\n.globl ___chkstk_ms\n__chkstk:\n___chkstk_ms:\n"
        "push %rcx\npush %rax\nlea 24(%rsp), %rcx\n"
        "1: cmp $0x1000, %rax\njb 2f\nsub $0x1000, %rcx\ntestb $0, (%rcx)\nsub $0x1000, %rax\njmp 1b\n"
        "2: sub %rax, %rcx\ntestb $0, (%rcx)\npop %rax\npop %rcx\nret\n");
