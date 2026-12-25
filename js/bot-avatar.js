/* Lumina AI — Lumina Bot's characters, drawn in code.
   A canvas port of the iPhone app's painter (ios-bot/LumiWidgets/Mascot.swift
   and BodyShape.swift): a body in one of 18 shapes, with a face that blinks,
   looks around, listens, thinks and talks. Same proportions, so a companion
   looks the same on both. New faces go at the end of FACES there and here;
   body outlines come from tools/companion-shapes.js.

     LM.botAvatar.html(companion, size, { mood, live })  -> markup for a list
     LM.botAvatar.paint(root)     draw every avatar in root (call after insert)
     LM.botAvatar.mood(el, mood)  change what a live one is doing            */
(function () {
  "use strict";
  window.LM = window.LM || {};

  /* [name, eyes, mouth, extras]. Saved by index: new ones go at the end. */
  const FACES = [
    ["Classic", "pill", "smile"], ["Dots", "dot", "smile"], ["Big eyes", "round", "smile"], ["Cat", "pill", "cat"],
    ["Joyful", "arc", "grin"], ["Calm", "line", "small"], ["Wink", "wink", "grin"], ["Sparkle", "star", "smile"],
    ["In love", "heart", "smile", "blush"], ["Boxy", "square", "flat"], ["Wide", "oval", "grin"], ["Fang", "dot", "fang"],
    ["One eye", "cyclops", "smile"], ["Lashes", "lash", "smile", "blush"], ["Surprised", "round", "oh"], ["Cheeky", "pill", "tongue"],
    ["Freckles", "dot", "smile", "freckles"], ["Serious", "pill", "flat", "level"], ["Shades", "shades", "grin"],
    ["Shy", "tiny", "small", "blush"],
    ["Moon", "pill", "smile"],   /* 20: Lumi. Older saves kept the moon body here; look() turns it into one */
    /* Dec 25, 2026 */
    ["Beaming", "arc", "open", "blush"], ["Laughing", "squeeze", "open"], ["Starry", "star", "open"], ["Toothy", "round", "teeth"],
    ["Relaxed", "closed", "smile"], ["Dreamy", "half", "small", "blush"], ["Sleepy", "half", "flat"], ["Blushing", "arc", "small", "blush"],
    ["Kiss", "wink", "kiss", "blush"], ["Smitten", "heart", "open", "blush"], ["Shiny eyes", "glossy", "smile"], ["Glasses", "dot", "smile", "glasses"],
    ["Clever", "pill", "smirk", "glasses"], ["Smirk", "half", "smirk"], ["Grumpy", "pill", "frown", "angry"], ["Worried", "round", "wavy", "worried"],
    ["Dizzy", "swirl", "wavy"], ["Robot", "square", "grid"], ["Moustache", "dot", "small", "tache"],
    ["Kitty", "glossy", "cat", "whiskers nose"], ["Puppy", "dot", "cat", "muzzle nose"], ["Bunny", "glossy", "buck", "nose"],
    ["Chick", "dot", "beak", "blush"], ["Teddy", "tiny", "small", "muzzle nose"]
  ].map(function (f) {
    const o = { name: f[0], eyes: f[1], mouth: f[2], brows: "" };
    (f[3] || "").split(" ").forEach(function (x) { if (x === "level" || x === "angry" || x === "worried") o.brows = x; else if (x) o[x] = true; });
    return o;
  });
  const MOON_FACE = 20;
  /* how the editor sorts them: [heading, indexes into FACES] */
  const FACE_GROUPS = [
    ["Everyday", [0, 1, 2, 31, 10, 9, 16, 14]],
    ["Happy", [4, 21, 22, 23, 24, 7, 6, 15]],
    ["Calm", [5, 25, 26, 27, 19]],
    ["Sweet", [8, 30, 29, 28, 13]],
    ["With attitude", [18, 33, 34, 17, 35, 36, 37]],
    ["Silly", [32, 39, 38, 11, 12]],
    ["Animals", [3, 40, 41, 42, 43, 44]]
  ];

  /* Bodies, saved by id. face: how far down the face sits (in body radii) and
     its size. r: the outline, see tools/companion-shapes.js; round and moon
     are drawn by their own functions below. */
  const SHAPES = [
    { id: "round", name: "Blob", group: "soft", y: 0, k: 1 },
    { id: "circle", name: "Circle", group: "soft", y: 0, k: 1, r: "0 -980 51 -979 102 -975 153 -968 204 -959 254 -947 303 -932 351 -915 399 -895 445 -873 490 -849 534 -822 576 -793 617 -762 656 -728 693 -693 728 -656 762 -617 793 -576 822 -534 849 -490 873 -445 895 -399 915 -351 932 -303 947 -254 959 -204 968 -153 975 -102 979 -51 980 0 979 51 975 102 968 153 959 204 947 254 932 303 915 351 895 399 873 445 849 490 822 534 793 576 762 617 728 656 693 693 656 728 617 762 576 793 534 822 490 849 445 873 399 895 351 915 303 932 254 947 204 959 153 968 102 975 51 979 0 980" },
    { id: "egg", name: "Egg", group: "soft", y: .12, k: .92, r: "0 -1040 49 -1038 98 -1032 146 -1021 192 -1007 238 -989 282 -967 324 -941 363 -912 400 -880 434 -845 465 -807 493 -766 517 -724 537 -679 556 -634 576 -589 595 -544 614 -499 634 -454 653 -409 672 -363 692 -318 711 -273 730 -228 750 -183 769 -138 787 -93 803 -46 816 1 826 49 834 98 838 146 840 195 839 244 835 293 828 342 818 390 806 437 791 484 773 530 752 574 729 617 703 659 675 699 645 738 613 775 578 809 542 842 503 873 463 901 421 927 378 950 334 971 288 989 242 1004 194 1017 146 1027 98 1034 49 1039 0 1040" },
    { id: "pebble", name: "Pebble", group: "soft", y: .03, k: .94, r: "0 -815 50 -814 101 -811 151 -807 201 -800 251 -792 300 -782 349 -770 398 -756 446 -740 493 -722 539 -703 585 -681 630 -657 673 -632 715 -604 756 -574 796 -543 833 -509 869 -474 903 -436 934 -397 963 -355 989 -312 1012 -267 1033 -221 1049 -174 1063 -125 1072 -75 1078 -25 1080 25 1078 76 1072 126 1063 175 1049 224 1033 271 1012 318 989 363 963 406 934 447 903 486 869 524 833 560 796 593 756 625 715 654 673 682 630 708 585 731 539 753 493 773 446 790 398 806 349 820 300 832 251 842 201 851 151 857 101 862 50 864 0 865" },
    { id: "drop", name: "Drop", group: "soft", y: .22, k: .9, r: "0 -1040 45 -1026 76 -991 103 -952 130 -913 157 -873 184 -834 211 -795 238 -756 265 -717 292 -678 320 -639 347 -600 376 -562 408 -527 441 -493 475 -459 508 -425 542 -392 575 -357 606 -322 637 -285 665 -247 692 -208 716 -167 738 -125 758 -81 775 -37 789 9 801 55 810 101 816 149 820 196 821 244 819 291 815 338 807 385 797 432 785 478 770 523 752 567 732 610 709 652 684 692 657 731 627 769 595 804 562 838 526 869 489 899 450 926 409 951 367 973 324 993 280 1011 235 1026 189 1038 142 1048 95 1054 48 1059 0 1060" },
    { id: "heart", name: "Heart", group: "soft", y: -.08, k: .92, r: "0 -655 42 -679 78 -714 117 -745 158 -772 202 -796 248 -815 295 -831 344 -842 393 -848 443 -850 493 -847 542 -840 591 -829 638 -813 683 -793 727 -769 768 -741 807 -710 843 -675 875 -637 903 -596 928 -553 949 -508 966 -461 978 -413 986 -363 990 -314 989 -264 983 -214 973 -166 959 -118 940 -72 918 -27 891 15 861 54 827 91 793 128 760 165 726 201 692 238 658 274 624 311 590 347 557 384 523 421 489 457 455 494 421 530 387 567 354 604 320 640 286 677 252 713 218 750 185 787 157 828 128 869 93 904 49 927 0 935" },
    { id: "square", name: "Square", group: "angles", y: 0, k: 1, r: "0 -910 56 -910 112 -910 167 -910 223 -910 279 -910 335 -910 391 -910 446 -910 502 -910 558 -910 614 -907 668 -896 720 -875 768 -846 810 -810 846 -768 875 -720 896 -668 907 -614 910 -558 910 -502 910 -446 910 -391 910 -335 910 -279 910 -223 910 -167 910 -112 910 -56 910 0 910 56 910 112 910 167 910 223 910 279 910 335 910 391 910 446 910 502 910 558 907 614 896 668 875 720 846 768 810 810 768 846 720 875 668 896 614 907 558 910 502 910 446 910 391 910 335 910 279 910 223 910 167 910 112 910 56 910 0 910" },
    { id: "triangle", name: "Triangle", group: "angles", y: .16, k: .8, r: "0 -1000 50 -995 99 -982 145 -960 186 -930 220 -893 248 -850 275 -807 301 -763 327 -720 354 -677 380 -633 406 -590 433 -546 459 -503 485 -460 512 -416 538 -373 564 -329 591 -286 617 -242 643 -199 670 -156 696 -112 722 -69 749 -25 775 18 801 61 828 105 854 148 880 192 907 235 933 278 959 322 986 365 1006 412 1017 461 1020 512 1013 562 997 610 973 655 941 695 903 728 859 753 812 771 762 779 711 780 660 780 609 780 559 780 508 780 457 780 406 780 355 780 305 780 254 780 203 780 152 780 102 780 51 780 0 780" },
    { id: "diamond", name: "Diamond", group: "angles", y: 0, k: .88, r: "0 -1070 52 -1065 101 -1050 147 -1026 188 -994 224 -958 261 -921 298 -884 334 -848 371 -811 408 -774 444 -738 481 -701 518 -664 554 -628 591 -591 628 -554 664 -518 701 -481 738 -444 774 -408 811 -371 848 -334 884 -298 921 -261 958 -224 994 -188 1026 -147 1050 -101 1065 -52 1070 0 1065 52 1050 101 1026 147 994 188 958 224 921 261 884 298 848 334 811 371 774 408 738 444 701 481 664 518 628 554 591 591 554 628 518 664 481 701 444 738 408 774 371 811 334 848 298 884 261 921 224 958 188 994 147 1026 101 1050 52 1065 0 1070" },
    { id: "hexagon", name: "Hexagon", group: "angles", y: 0, k: .96, r: "0 -1040 52 -1034 102 -1017 148 -992 193 -966 239 -939 284 -913 330 -887 375 -860 421 -834 466 -808 512 -782 557 -755 603 -729 649 -703 694 -676 740 -650 785 -624 830 -597 870 -562 901 -520 922 -472 932 -421 933 -368 933 -315 933 -263 933 -210 933 -158 933 -105 933 -53 933 0 933 53 933 105 933 158 933 210 933 263 933 315 933 368 932 421 922 472 901 520 870 562 830 597 785 624 740 650 694 676 649 703 603 729 557 755 512 782 466 808 421 834 375 860 330 887 284 913 239 939 193 966 148 992 102 1017 52 1034 0 1040" },
    { id: "star", name: "Star", group: "nature", y: .04, k: .82, r: "0 -1060 53 -1052 102 -1028 141 -991 175 -948 208 -905 241 -863 274 -820 307 -777 340 -734 373 -691 406 -648 440 -605 491 -587 542 -568 593 -550 644 -532 695 -514 746 -496 797 -477 848 -459 899 -441 946 -415 984 -376 1008 -328 1017 -274 1009 -221 987 -172 956 -127 925 -82 895 -38 864 7 833 52 803 97 772 141 742 186 711 231 709 285 708 339 706 394 705 448 703 502 702 556 700 610 699 665 697 719 687 772 661 820 623 858 575 882 522 892 468 885 416 870 364 855 312 839 260 824 208 809 156 793 104 778 52 763 0 748" },
    { id: "moon", name: "Moon", group: "nature", y: 0, k: 1 },
    { id: "cloud", name: "Cloud", group: "nature", y: .08, k: .92, r: "0 -860 49 -858 98 -851 147 -840 194 -825 239 -806 283 -783 325 -756 364 -726 400 -692 433 -655 463 -616 489 -574 511 -529 529 -483 560 -446 608 -440 658 -436 706 -428 754 -414 799 -395 843 -371 883 -342 920 -310 954 -274 984 -234 1009 -191 1029 -146 1044 -99 1055 -51 1059 -2 1059 48 1054 97 1043 145 1027 192 1006 237 980 279 950 318 916 354 878 386 837 414 794 437 750 461 718 498 698 543 674 586 645 626 611 663 573 695 532 722 488 745 442 762 394 773 345 779 295 779 246 777 196 777 147 783 99 792 49 798 0 800" },
    { id: "flower", name: "Flower", group: "nature", y: 0, k: .86, r: "0 -1060 58 -1056 115 -1043 169 -1023 220 -994 266 -959 306 -917 340 -870 367 -818 386 -764 412 -713 468 -716 525 -727 583 -730 641 -724 697 -710 751 -687 801 -658 846 -621 885 -578 918 -530 943 -478 961 -422 970 -365 971 -307 963 -249 947 -193 924 -140 892 -91 854 -47 823 0 854 47 892 91 924 140 947 193 963 249 971 307 970 365 961 422 943 478 918 530 885 578 846 621 801 658 751 687 697 710 641 724 583 730 525 727 468 716 412 713 386 764 367 818 340 870 306 917 266 959 220 994 169 1023 115 1043 58 1056 0 1060" },
    { id: "cat", name: "Cat", group: "animals", y: .14, k: .94, r: "0 -720 54 -718 108 -714 162 -706 216 -700 270 -702 323 -715 371 -738 418 -766 465 -793 512 -820 559 -847 606 -875 653 -902 701 -927 753 -922 787 -881 793 -827 798 -773 803 -719 808 -665 813 -611 819 -557 824 -503 829 -449 834 -395 839 -341 846 -287 855 -233 865 -180 876 -127 886 -74 894 -20 897 34 893 88 892 142 890 196 884 250 874 304 860 356 843 408 823 458 800 507 773 554 744 600 711 643 676 685 639 724 599 761 556 795 512 826 466 855 419 881 369 904 319 924 267 941 215 955 162 966 108 974 54 978 0 980" },
    { id: "bear", name: "Bear", group: "animals", y: .13, k: .96, r: "0 -720 58 -718 116 -713 173 -704 230 -691 286 -675 341 -656 391 -672 410 -727 437 -779 474 -824 518 -861 570 -888 625 -905 683 -910 741 -904 796 -886 847 -857 891 -819 926 -773 952 -721 966 -665 970 -607 961 -550 942 -495 912 -445 872 -403 825 -369 776 -338 779 -284 807 -233 831 -180 851 -126 868 -70 880 -13 888 45 892 103 892 161 888 219 879 276 867 333 850 389 830 443 805 496 778 547 746 596 712 643 674 687 633 729 590 768 544 804 496 837 446 866 394 893 341 916 286 935 230 951 174 964 116 973 58 978 0 980" },
    { id: "bunny", name: "Bunny", group: "animals", y: .42, k: .8, r: "0 -220 60 -236 84 -292 88 -355 91 -418 94 -481 97 -544 100 -607 103 -670 106 -733 110 -796 118 -859 142 -917 181 -966 232 -1003 291 -1025 353 -1030 415 -1017 471 -989 517 -946 550 -893 568 -833 568 -770 559 -707 549 -645 540 -583 530 -520 521 -458 512 -396 502 -333 493 -271 484 -208 477 -146 495 -86 536 -39 583 3 626 49 665 99 698 153 725 210 746 269 760 330 767 393 767 456 759 519 744 580 722 639 693 695 659 748 620 798 576 843 529 884 478 921 424 954 367 982 309 1006 249 1025 188 1041 126 1051 63 1058 0 1060" },
    { id: "axolotl", name: "Axolotl", group: "animals", y: .05, k: .92, r: "0 -686 66 -684 131 -676 196 -664 260 -647 322 -625 384 -603 449 -604 505 -638 551 -684 597 -731 653 -766 718 -772 778 -748 822 -699 838 -636 823 -572 782 -522 728 -484 679 -440 676 -379 731 -346 797 -350 860 -369 924 -384 988 -370 1039 -329 1065 -269 1062 -204 1029 -147 975 -112 910 -100 849 -76 832 -17 869 36 929 62 994 74 1051 106 1087 161 1094 226 1071 287 1023 331 960 348 896 336 831 332 782 373 753 432 721 490 684 544 643 596 597 644 548 688 496 728 440 763 382 794 322 821 260 843 196 860 131 872 66 880 0 882" }
  ];
  SHAPES.forEach(function (x) { if (x.r) x.r = x.r.split(" ").map(function (n) { return n / 1000; }); });
  const SHAPE_GROUPS = [["Soft", "soft"], ["Angles", "angles"], ["Nature", "nature"], ["Animals", "animals"]].map(function (g) {
    return [g[0], SHAPES.filter(function (x) { return x.group === g[1]; }).map(function (x) { return x.id; })];
  });
  const SMILES = ["pill", "dot", "tiny", "round", "oval", "square", "line", "lash", "half", "glossy"];       /* eyes that turn into ^ ^ */
  const BLINKS = ["pill", "dot", "tiny", "round", "oval", "square", "lash", "cyclops", "glossy"];

  /* what to draw for a companion: older saves have no body, and Moon was a face */
  function look(c) {
    const face = Math.abs(c.face || 0) % FACES.length;
    const moon = face === MOON_FACE;
    return { face: moon ? 0 : face, body: SHAPES.some(function (x) { return x.id === c.body; }) ? c.body : moon ? "moon" : "round" };
  }

  const TAU = Math.PI * 2;
  const reduce = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

  function rgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return "rgba(" + (n >> 16 & 255) + "," + (n >> 8 & 255) + "," + (n & 255) + "," + a + ")";
  }

  /* how bright a colour is, 0 to 1 (WCAG) */
  function light(hex) {
    const n = parseInt(hex.slice(1), 16);
    const v = [n >> 16 & 255, n >> 8 & 255, n & 255].map(function (x) { x /= 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  }

  /* a pale colour's own very dark shade, for the face drawn on it */
  function deep(hex) {
    const n = parseInt(hex.slice(1), 16), c = [n >> 16 & 255, n >> 8 & 255, n & 255], low = Math.min(c[0], c[1], c[2]) * 0.13;
    return c.map(function (x) { return Math.round(x * 0.26 - low); }).join(",");
  }

  /* o: { t, mood, a, b, animate, face, body, onLight } on a side × side square */
  function draw(g, side, o) {
    const t = o.t, mood = o.mood, face = o.face, body0 = o.body, sin = Math.sin;
    const moonBody = body0.id === "moon";
    /* One flat colour: no gradient and no shine, a dark face on the pale ones */
    const flat = o.a === o.b, lum = flat ? light(o.a) : 0.3;
    /* the moon's face has no backdrop: white on dark, black on light */
    const darkInk = moonBody ? !!o.onLight : lum > 0.45;
    const onDark = moonBody ? !o.onLight : lum < 0.05;
    const ink = !darkInk ? "255,255,255" : moonBody ? "0,0,0" : deep(o.a);
    const solid = "rgba(" + ink + ",.96)";
    const bob = o.animate ? sin(t * 1.6) * side * 0.018 : 0;
    const breathe = o.animate ? 1 + sin(t * 1.1) * 0.012 : 1;
    const pulse = mood === "thinking" ? 1 + sin(t * 5) * 0.02 : 1;
    const body = side * 0.72 * breathe * pulse;
    const cx = side / 2, cy = side / 2 + bob, r = body / 2;
    const x0 = cx - r, y0 = cy - r;

    const fillGrad = g.createLinearGradient(x0, y0, x0 + body, y0 + body);
    fillGrad.addColorStop(0, o.a);
    fillGrad.addColorStop(1, o.b);
    function layer(fn) { g.save(); fn(); g.restore(); }
    function glow(path, blur, alpha) {
      layer(function () {
        g.globalAlpha = alpha;
        if ("filter" in g) g.filter = "blur(" + blur + "px)";
        g.fillStyle = fillGrad;
        g.fill(path);
      });
    }
    function ring() {
      if (mood !== "thinking") return;
      layer(function () {
        const rr = r + side * 0.05;
        g.lineWidth = side * 0.018;
        g.lineCap = "round";
        if (g.createConicGradient) {
          const c = g.createConicGradient(t * 2.4, cx, cy);
          c.addColorStop(0, rgba(o.a, 0)); c.addColorStop(0.33, o.b); c.addColorStop(0.66, o.a); c.addColorStop(1, rgba(o.a, 0));
          g.strokeStyle = c;
        } else g.strokeStyle = o.b;
        g.beginPath(); g.arc(cx, cy, rr, 0, TAU); g.stroke();
      });
    }

    /* white on a white page and black on a black one still show their edge */
    function edge(path) {
      if (lum <= 0.7 && lum >= 0.05) return;
      g.lineWidth = Math.max(1, side * 0.008);
      g.strokeStyle = lum > 0.7 ? "rgba(0,0,0,.16)" : "rgba(255,255,255,.24)";
      g.stroke(path);
    }

    if (moonBody) {
      const sway = o.animate ? sin(t * 0.8) * 0.05 : 0;
      g.save();
      g.translate(cx, cy); g.rotate(sway); g.translate(-cx, -cy);
      const moon = crescent(cx, cy, r);
      glow(moon, side * 0.08, mood === "thinking" ? 0.65 + 0.2 * sin(t * 4) : 0.55);
      g.fillStyle = fillGrad; g.fill(moon);
      edge(moon);
      if (!flat) layer(function () {
        g.clip(moon);
        g.globalAlpha = 0.35;
        const gx = x0 + body * 0.25, gy = y0 + body * 0.3;
        const l = g.createRadialGradient(gx, gy, 0, gx, gy, body * 0.7);
        l.addColorStop(0, "#fff"); l.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = l; g.fill(moon);
      });
      if (!flat) layer(function () {
        g.clip(moon);
        if ("filter" in g) g.filter = "blur(" + side * 0.012 + "px)";
        g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = r * 0.09; g.lineCap = "round";
        g.beginPath(); g.arc(cx, cy, r * 0.8, 200 * Math.PI / 180, 250 * Math.PI / 180); g.stroke();
      });
      g.restore();
      ring();
      [[0.5, -0.42, 0.05, 0], [0.62, -0.2, 0.035, 1.9]].forEach(function (s) {
        const tw = o.animate ? 0.55 + 0.45 * sin(t * 2.2 + s[3]) : 0.9;
        const x = cx + s[0] * body, y = cy + s[1] * body, sr = body * s[2] * (0.8 + 0.2 * tw), q = sr * 0.28;
        g.beginPath();
        g.moveTo(x, y - sr);
        g.quadraticCurveTo(x + q, y - q, x + sr, y);
        g.quadraticCurveTo(x + q, y + q, x, y + sr);
        g.quadraticCurveTo(x - q, y + q, x - sr, y);
        g.quadraticCurveTo(x - q, y - q, x, y - sr);
        g.fillStyle = o.onLight ? rgba(lum > 0.7 ? "#9aa0a8" : o.b, 0.85 * tw) : "rgba(255,255,255," + 0.85 * tw + ")";
        g.fill();
      });
      /* the face sits in the hollow, as in the app icon */
      const dx = r * 0.24, dy = r * 0.08;
      drawFace(cx + dx * Math.cos(sway) - dy * Math.sin(sway), cy + dx * Math.sin(sway) + dy * Math.cos(sway), body * 0.8);
      return;
    }

    const wobble = mood === "talking" ? 1.6 : mood === "thinking" ? 1.2 : 1;
    const shape = blob(cx, cy, r, o.animate ? t : 0, wobble, body0.r);
    glow(shape, side * 0.09, mood === "thinking" ? 0.5 + 0.2 * sin(t * 4) : 0.38);
    g.fillStyle = fillGrad; g.fill(shape);
    edge(shape);
    if (!flat) layer(function () {
      g.clip(shape);
      if ("filter" in g) g.filter = "blur(" + side * 0.05 + "px)";
      g.fillStyle = "rgba(255,255,255,.28)";
      g.beginPath(); g.ellipse(x0 + body * 0.37, y0 + body * 0.23, body * 0.25, body * 0.17, 0, 0, TAU); g.fill();
    });
    ring();
    drawFace(cx, cy + body0.y * r, body * body0.k);

    function drawFace(fx, fy, s) {
      let lx = 0, ly = 0;
      if (o.animate) {
        if (mood === "idle" || mood === "happy") lx = sin(t * 0.45) * s * 0.035;
        else if (mood === "listening") ly = s * 0.04;
        else if (mood === "thinking") { lx = s * 0.05; ly = -s * 0.05; }
      }
      const ey = fy - s * 0.06 + ly, gap = s * 0.17, ew = s * 0.1, eh = s * 0.16;
      const blinking = o.animate && t % 4.3 < 0.13 && mood !== "happy" && mood !== "sleepy";
      if (face.eyes === "shades") shades(fx + lx, ey);
      else if (face.eyes === "cyclops") eye("cyclops", fx + lx, ey, 1);
      else [-1, 1].forEach(function (d) { eye(face.eyes === "wink" ? (d > 0 ? "arc" : "pill") : face.eyes, fx + d * gap + lx, ey, d); });

      if (face.glasses) {
        const q = s * 0.125, w = s * 0.022;
        [-1, 1].forEach(function (d) { g.beginPath(); g.arc(fx + d * gap + lx, ey, q, 0, TAU); g.strokeStyle = solid; g.lineWidth = w; g.stroke(); });
        line([[fx - gap + q + lx, ey], [fx + gap - q + lx, ey]], w);
      }
      if (face.brows) {
        /* up at the outer end for a grumpy face, at the inner end for a worried one */
        const tilt = mood === "happy" ? 0 : face.brows === "angry" ? s * 0.026 : face.brows === "worried" ? -s * 0.022 : 0;
        const lift = mood === "thinking" || mood === "listening" ? s * 0.025 : mood === "happy" ? s * 0.015 : 0;
        const by = ey - eh * 0.85 - lift;
        [-1, 1].forEach(function (d) {
          const x = fx + d * gap + lx;
          const slope = d * (tilt || s * 0.008);
          line([[x - ew * 0.7, by + slope], [x + ew * 0.7, by - slope]], s * (tilt ? 0.03 : 0.022), "rgba(" + ink + ",.9)");
        });
      }
      if (face.blush || mood === "happy" || mood === "talking") {
        [-1, 1].forEach(function (d) { oval(fx + d * gap * 1.45, ey + eh * 0.55 + s * 0.03, s * 0.055, s * 0.03, "rgba(255,122,182,.38)"); });
      }
      if (face.freckles) {
        [-1, 1].forEach(function (d) {
          [[-0.03, 0], [0, 0.022], [0.03, 0]].forEach(function (f) {
            oval(fx + d * gap * 1.35 + f[0] * s, ey + eh * 0.75 + f[1] * s, s * 0.009, s * 0.009, onDark ? "rgba(255,255,255,.4)" : "rgba(0,0,0,.22)");
          });
        });
      }
      const mx = fx + lx * 0.6, my = fy + s * 0.13 + ly * 0.5;
      if (face.muzzle) oval(mx, my - s * 0.01, s * 0.135, s * 0.1, "rgba(" + ink + ",.2)");
      if (face.whiskers) {
        [-1, 1].forEach(function (d) {
          line([[mx + d * s * 0.22, my - s * 0.012], [mx + d * s * 0.34, my - s * 0.035]], s * 0.018, "rgba(" + ink + ",.8)");
          line([[mx + d * s * 0.22, my + s * 0.03], [mx + d * s * 0.34, my + s * 0.04]], s * 0.018, "rgba(" + ink + ",.8)");
        });
      }
      if (face.nose) oval(mx, my - s * 0.05, s * 0.032, s * 0.023);
      if (face.tache) {
        g.beginPath(); g.moveTo(mx, my - s * 0.045);
        g.bezierCurveTo(mx + s * 0.05, my - s * 0.085, mx + s * 0.1, my - s * 0.03, mx + s * 0.17, my - s * 0.055);
        g.bezierCurveTo(mx + s * 0.14, my + s * 0.035, mx + s * 0.04, my + s * 0.02, mx, my - s * 0.005);
        g.bezierCurveTo(mx - s * 0.04, my + s * 0.02, mx - s * 0.14, my + s * 0.035, mx - s * 0.17, my - s * 0.055);
        g.bezierCurveTo(mx - s * 0.1, my - s * 0.03, mx - s * 0.05, my - s * 0.085, mx, my - s * 0.045);
        g.closePath(); g.fillStyle = solid; g.fill();
      }
      mouth(mx, my + (face.tache ? s * 0.06 : face.nose ? s * 0.012 : 0));

      function eye(kind, x, y, d) {
        let k = kind;
        if (mood === "sleepy") k = "closed";
        if (mood === "happy" && SMILES.indexOf(kind) >= 0) k = "arc";
        const sq = blinking && BLINKS.indexOf(k) >= 0 ? 0.12 : 1;
        if (k === "arc") curve(x - ew * 0.7, y + eh * 0.12, x, y - eh * 0.55, x + ew * 0.7, y + eh * 0.12, ew * 0.42);
        else if (k === "closed") curve(x - ew * 0.65, y, x, y + eh * 0.35, x + ew * 0.65, y, ew * 0.36);
        else if (k === "line") line([[x - ew * 0.65, y], [x + ew * 0.65, y]], ew * 0.4);
        else if (k === "dot" || k === "tiny") { const q = ew * (k === "tiny" ? 0.36 : 0.55); oval(x, y, q, q * sq); }
        else if (k === "round" || k === "cyclops") {
          const q = ew * (k === "cyclops" ? 1.3 : 0.875);
          oval(x, y, q, q * sq);
          if (sq === 1 && darkInk) oval(x + q * 0.3 + lx * 0.4, y - q * 0.32 + ly * 0.4, q * 0.3, q * 0.3, "rgba(255,255,255,.92)");
          else if (sq === 1) {
            const pr = q * 0.45, px = x + lx * 0.6, py = y + ly * 0.6;
            oval(px, py, pr, pr, "rgba(0,0,0,.75)");
            oval(px + pr * 0.25, py - pr * 0.41, pr * 0.35, pr * 0.35, "rgba(255,255,255,.9)");
          }
        } else if (k === "half") {
          /* a round eye with its lid halfway down */
          const q = ew * 0.95, ly2 = y - q * 0.1;
          g.beginPath(); g.ellipse(x, ly2, q, q, 0, 0, Math.PI); g.closePath(); g.fillStyle = solid; g.fill();
          oval(x + lx * 0.6, ly2 + q * 0.38, q * 0.34, q * 0.34, darkInk ? "rgba(255,255,255,.9)" : "rgba(0,0,0,.75)");
          line([[x - q * 1.1, ly2], [x + q * 1.1, ly2]], ew * 0.28);
        } else if (k === "glossy") {
          /* big dark eyes with two lights in them; pale ones where dark wouldn't show */
          const rx = ew * 0.8, ry = eh * 0.62;
          oval(x, y, rx, ry * sq, onDark ? solid : "rgba(20,20,26,.86)");
          if (sq === 1) {
            const c = onDark ? "rgba(20,20,26,.86)" : "rgba(255,255,255,.95)";
            oval(x - rx * 0.28 + lx * 0.3, y - ry * 0.36 + ly * 0.3, rx * 0.36, rx * 0.36, c);
            oval(x + rx * 0.32 + lx * 0.3, y + ry * 0.36 + ly * 0.3, rx * 0.17, rx * 0.17, c);
          }
        } else if (k === "squeeze") {
          const w = ew * 0.62, h = eh * 0.4;
          g.beginPath(); g.moveTo(x + d * w, y - h); g.lineTo(x - d * w, y); g.lineTo(x + d * w, y + h);
          g.strokeStyle = solid; g.lineWidth = ew * 0.4; g.lineCap = g.lineJoin = "round"; g.stroke();
        } else if (k === "swirl") {
          const turn = o.animate ? t * 1.8 : 0;
          g.beginPath();
          for (let i = 0; i <= 40; i++) {
            const v = i / 40, a = v * TAU * 2.1 + turn, q = ew * 0.95 * v;
            if (i) g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); else g.moveTo(x, y);
          }
          g.strokeStyle = solid; g.lineWidth = ew * 0.27; g.lineCap = g.lineJoin = "round"; g.stroke();
        } else if (k === "oval") oval(x, y, ew * 0.875, eh * 0.36 * sq);
        else if (k === "square") { const q = ew * 1.3; box(x, y, q, q * sq, Math.min(q, q * sq) * 0.3); }
        else if (k === "star") {
          const q = ew * 0.95, n = q * 0.32;
          poly([[x, y - q], [x + n, y - n], [x + q, y], [x + n, y + n], [x, y + q], [x - n, y + n], [x - q, y], [x - n, y - n]]);
        } else if (k === "heart") {
          const w = ew * 1.6, q = w * 0.27;
          oval(x - w * 0.5 + q, y - w * 0.38 + q, q, q);
          oval(x + w * 0.5 - q, y - w * 0.38 + q, q, q);
          poly([[x - w * 0.49, y - w * 0.16], [x + w * 0.49, y - w * 0.16], [x, y + w * 0.42]]);
        } else {
          box(x, y, ew, eh * sq, Math.min(ew, eh * sq) / 2);
          if (k === "lash" && sq === 1) line([[x + d * ew * 0.35, y - eh * 0.38], [x + d * ew, y - eh * 0.62]], ew * 0.26);
        }
      }
      function shades(x, y) {
        const w = gap * 2 + ew * 2.6, h = eh * (mood === "sleepy" ? 0.7 : 0.95), sy = y - (mood === "happy" ? eh * 0.12 : 0);
        box(x, sy, w, h, h * 0.45, onDark ? solid : "rgba(0,0,0,.78)");
        line([[x - w / 2 + w * 0.16, sy - h / 2 + h * 0.68], [x - w / 2 + w * 0.3, sy - h / 2 + h * 0.3]], h * 0.13, onDark ? "rgba(0,0,0,.35)" : "rgba(255,255,255,.55)");
      }
      function smile(x, y, w, depth) { curve(x - w, y - s * 0.01, x, y + depth, x + w, y - s * 0.01, s * 0.026); }
      function beak(x, y, open) {
        g.beginPath();
        g.moveTo(x - s * 0.055, y + open); g.quadraticCurveTo(x, y + open + s * 0.065, x + s * 0.055, y + open); g.closePath();
        g.fillStyle = "#e8740c"; g.fill();
        g.beginPath();
        g.moveTo(x - s * 0.08, y); g.quadraticCurveTo(x, y - s * 0.11, x + s * 0.08, y); g.quadraticCurveTo(x, y + s * 0.045, x - s * 0.08, y); g.closePath();
        g.fillStyle = "#ffa726"; g.fill();
        g.strokeStyle = "rgba(0,0,0,.22)"; g.lineWidth = s * 0.008; g.stroke();
      }
      function mouth(x, y) {
        if (face.mouth === "beak") { beak(x, y, mood === "talking" ? s * 0.03 * Math.abs(sin(t * 13)) : mood === "happy" ? s * 0.012 : 0); return; }
        if (mood === "talking") { oval(x, y, s * 0.06, s * (0.0125 + 0.0225 * Math.abs(sin(t * 13)))); return; }
        if (mood === "thinking") { oval(x + s * 0.045, y, s * 0.025, s * 0.02); return; }
        if (mood === "sleepy" || mood === "listening") { line([[x - s * 0.04, y], [x + s * 0.04, y]], s * 0.024); return; }
        const happy = mood === "happy";
        let k = face.mouth;
        if (happy && (k === "flat" || k === "oh" || k === "frown" || k === "wavy" || k === "smirk")) k = "smile";
        if (k === "grin") {
          const w = happy ? s * 0.13 : s * 0.11;
          g.beginPath(); g.moveTo(x - w, y - s * 0.015); g.lineTo(x + w, y - s * 0.015);
          g.quadraticCurveTo(x, y + (happy ? s * 0.15 : s * 0.12), x - w, y - s * 0.015);
          g.fillStyle = solid; g.fill();
        } else if (k === "cat") {
          const w = s * 0.055;
          g.beginPath(); g.moveTo(x - w * 2, y - s * 0.01);
          g.quadraticCurveTo(x - w, y + s * 0.055, x, y - s * 0.01);
          g.quadraticCurveTo(x + w, y + s * 0.055, x + w * 2, y - s * 0.01);
          g.strokeStyle = solid; g.lineWidth = s * 0.024; g.lineCap = g.lineJoin = "round"; g.stroke();
        } else if (k === "open") {
          const w = happy ? s * 0.125 : s * 0.11, h = happy ? s * 0.2 : s * 0.175;
          layer(function () {
            g.beginPath(); g.moveTo(x - w, y - s * 0.02); g.lineTo(x + w, y - s * 0.02);
            g.bezierCurveTo(x + w * 0.95, y - s * 0.02 + h * 0.75, x - w * 0.95, y - s * 0.02 + h * 0.75, x - w, y - s * 0.02);
            g.closePath(); g.fillStyle = solid; g.fill(); g.clip();
            oval(x, y - s * 0.02 + h * 0.56, w * 0.55, h * 0.24, "#ff6b9d");
          });
        } else if (k === "teeth" || k === "grid") {
          const w = s * (happy ? 0.23 : 0.2), h = s * (happy ? 0.09 : 0.075), c = "rgba(" + (darkInk ? "255,255,255" : "0,0,0") + ",.4)";
          box(x, y + s * 0.01, w, h, h * (k === "grid" ? 0.2 : 0.45));
          [-0.25, 0, 0.25].forEach(function (f) { line([[x + f * w, y + s * 0.01 - h * 0.36], [x + f * w, y + s * 0.01 + h * 0.36]], s * 0.01, c); });
          if (k === "grid") line([[x - w * 0.44, y + s * 0.01], [x + w * 0.44, y + s * 0.01]], s * 0.01, c);
        } else if (k === "smirk") curve(x - s * 0.055, y + s * 0.012, x + s * 0.045, y + s * 0.045, x + s * 0.085, y - s * 0.03, s * 0.026);
        else if (k === "frown") curve(x - s * 0.06, y + s * 0.035, x, y - s * 0.03, x + s * 0.06, y + s * 0.035, s * 0.026);
        else if (k === "wavy") {
          const w = s * 0.03, h = s * 0.035;
          g.beginPath(); g.moveTo(x - w * 3, y + s * 0.01);
          [-2, 0, 2].forEach(function (i, n) { g.quadraticCurveTo(x + i * w, y + s * 0.01 + (n % 2 ? h : -h), x + (i + 1) * w, y + s * 0.01); });
          g.strokeStyle = solid; g.lineWidth = s * 0.024; g.lineCap = g.lineJoin = "round"; g.stroke();
        } else if (k === "kiss") {
          g.beginPath(); g.moveTo(x - s * 0.015, y - s * 0.035);
          g.quadraticCurveTo(x + s * 0.05, y - s * 0.02, x, y + s * 0.002); g.quadraticCurveTo(x + s * 0.055, y + s * 0.02, x - s * 0.015, y + s * 0.04);
          g.strokeStyle = solid; g.lineWidth = s * 0.024; g.lineCap = g.lineJoin = "round"; g.stroke();
        } else if (k === "buck") {
          const top = y + (happy ? s * 0.032 : s * 0.014);
          smile(x, y, happy ? s * 0.1 : s * 0.075, happy ? s * 0.09 : s * 0.05);
          [-1, 1].forEach(function (d) { box(x + d * s * 0.017, top + s * 0.02, s * 0.03, s * 0.046, s * 0.008); });
        } else if (k === "flat") line([[x - s * 0.055, y + s * 0.01], [x + s * 0.055, y + s * 0.01]], s * 0.026);
        else if (k === "oh") oval(x, y + s * 0.02, s * 0.035, s * 0.04);
        else if (k === "small") smile(x, y, s * 0.045, happy ? s * 0.05 : s * 0.035);
        else {
          if (k === "tongue") oval(x, y + s * 0.035, s * 0.03, s * 0.03, "#ff6b9d");
          smile(x, y, k === "smile" && happy ? s * 0.11 : happy ? s * 0.1 : s * 0.075, happy ? s * (k === "tongue" ? 0.08 : 0.09) : s * 0.05);
          if (k === "fang") {
            const px = x + s * 0.035, py = y + (happy ? s * 0.025 : s * 0.012);
            poly([[px - s * 0.017, py], [px + s * 0.017, py], [px, py + s * 0.04]]);
          }
        }
      }
    }

    function oval(x, y, rx, ry, c) { g.fillStyle = c || solid; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.fill(); }
    function poly(pts) { g.beginPath(); pts.forEach(function (p, i) { if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); }); g.closePath(); g.fillStyle = solid; g.fill(); }
    function line(pts, w, c) {
      g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); g.lineTo(pts[1][0], pts[1][1]);
      g.strokeStyle = c || solid; g.lineWidth = w; g.lineCap = "round"; g.stroke();
    }
    function curve(ax, ay, qx, qy, bx, by, w) {
      g.beginPath(); g.moveTo(ax, ay); g.quadraticCurveTo(qx, qy, bx, by);
      g.strokeStyle = solid; g.lineWidth = w; g.lineCap = "round"; g.stroke();
    }
    function box(x, y, w, h, rad, c) {
      const l = x - w / 2, tp = y - h / 2;
      g.beginPath();
      g.moveTo(l + rad, tp);
      g.arcTo(l + w, tp, l + w, tp + h, rad); g.arcTo(l + w, tp + h, l, tp + h, rad);
      g.arcTo(l, tp + h, l, tp, rad); g.arcTo(l, tp, l + w, tp, rad);
      g.closePath(); g.fillStyle = c || solid; g.fill();
    }
  }

  /* a round blob whose edge ripples slowly; with an outline (SHAPES) it
     follows that instead, and ripples less so corners stay corners */
  function blob(cx, cy, base, phase, wobble, outline) {
    const n = outline ? 120 : 48, pts = [], p = new Path2D();
    for (let i = 0; i < n; i++) {
      if (outline) {
        const j = i <= 60 ? i : n - i, ox = outline[2 * j] * (i <= 60 ? 1 : -1), oy = outline[2 * j + 1];
        const th = Math.atan2(oy, ox);
        const q = base * (phase ? 1 + (Math.sin(3 * th + phase * 1.1) * 0.035 + Math.sin(5 * th - phase * 0.7) * 0.02) * wobble * 0.35 : 1);
        pts.push([cx + ox * q, cy + oy * q]);
        continue;
      }
      const a = i / n * TAU;
      const rr = base * (1 + (Math.sin(3 * a + phase * 1.1) * 0.035 + Math.sin(5 * a - phase * 0.7) * 0.02) * wobble);
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
    const mid = function (u, v) { return [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2]; };
    const m0 = mid(pts[n - 1], pts[0]);
    p.moveTo(m0[0], m0[1]);
    for (let i = 0; i < n; i++) { const m = mid(pts[i], pts[(i + 1) % n]); p.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]); }
    p.closePath();
    return p;
  }

  /* a circle with a smaller one taken out of its upper right: the outer arc
     the long way round, then back along the inner one */
  function crescent(cx, cy, r) {
    const ir = r * 0.7, ox = r * 0.33, oy = -r * 0.14, d = Math.hypot(ox, oy);
    const dir = Math.atan2(oy, ox);
    const p = new Path2D();
    const outer = Math.acos((d * d + r * r - ir * ir) / (2 * d * r));
    const inner = Math.acos((r * r - d * d - ir * ir) / (2 * d * ir));
    p.arc(cx, cy, r, dir + outer, dir - outer + TAU, false);
    p.arc(cx + ox, cy + oy, ir, dir - inner, dir + inner - TAU, true);
    p.closePath();
    return p;
  }

  /* ================= in the page ================= */

  function escAttr(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); }

  /* companion: { name, look, face, body, pfp } */
  function html(c, size, o) {
    o = o || {};
    const st = "width:" + size + "px;height:" + size + "px";
    if (c.pfp) return '<span class="bav bav-photo' + (o.live ? " bav-live" : "") + '" style="' + st + '"><img src="' + escAttr(c.pfp) + '" alt=""></span>';
    const l = look(c);
    return '<canvas class="bav" style="' + st + '" data-bav="' + (c.look || 0) + "," + l.face + "," + size + "," + l.body + '" data-mood="' + (o.mood || "idle") + '"' +
      (o.live ? " data-live" : "") + ' role="img" aria-label="' + escAttr(c.name) + '"></canvas>';
  }

  function onLight() { return getComputedStyle(document.documentElement).colorScheme.indexOf("light") >= 0; }

  function render(el, t, light) {
    const d = el.dataset.bav.split(","), p = d.map(Number);
    if (el.closest(".term")) light = false;   /* Lumina Code's terminal is dark in every theme */
    const px = Math.max(1, Math.round(p[2] * Math.min(3, window.devicePixelRatio || 1)));
    if (el.width !== px) { el.width = px; el.height = px; }
    const g = el.getContext("2d");
    const col = LM.botCore.COLORS[Math.abs(p[0]) % LM.botCore.COLORS.length];
    const live = "live" in el.dataset && !reduce.matches;
    g.clearRect(0, 0, px, px);
    draw(g, px, { t: live ? t : 1, mood: el.dataset.mood, a: col[0], b: col[1], animate: live, face: FACES[Math.abs(p[1]) % FACES.length], body: SHAPES.find(function (x) { return x.id === d[3]; }) || SHAPES[0], onLight: light });
  }

  function paint(root) {
    const light = onLight();
    (root || document).querySelectorAll("canvas[data-bav]").forEach(function (el) { render(el, 1, light); });
    if (!raf) raf = requestAnimationFrame(tick);
  }

  /* about 30 frames a second, only while a live one is on screen */
  let raf = 0, last = 0;
  function tick(ms) {
    raf = 0;
    const live = reduce.matches ? [] : Array.prototype.filter.call(document.querySelectorAll("canvas[data-live]"), function (el) { return el.offsetParent !== null; });
    if (!live.length) return;
    if (ms - last >= 32) {
      last = ms;
      const light = onLight();
      live.forEach(function (el) { render(el, Date.now() / 1000 % 100000, light); });
    }
    raf = requestAnimationFrame(tick);
  }

  function mood(el, m) {
    if (!el || !el.dataset || el.dataset.mood === m) return;
    el.dataset.mood = m;
    if (el.dataset.bav && (reduce.matches || !("live" in el.dataset))) render(el, 1, onLight());
  }

  /* a theme change flips the face's colour */
  if (window.MutationObserver && document.documentElement) {
    new MutationObserver(function () { paint(); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }

  LM.botAvatar = { FACES: FACES, FACE_GROUPS: FACE_GROUPS, SHAPES: SHAPES, SHAPE_GROUPS: SHAPE_GROUPS, look: look, light: light, html: html, paint: paint, mood: mood };
})();
