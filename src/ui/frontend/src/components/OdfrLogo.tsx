export function OdfrLogo({ size = 30, className, wordmark = false }: { size?: number; className?: string; wordmark?: boolean }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" className={className} width={wordmark ? 99 : size} height={wordmark ? 36 : size} viewBox={wordmark ? "74 566 1091 392" : "70 561 406 402"}>
      <g fill="var(--logo-rust, #c44c1b)">
      <path fillRule="evenodd" d="M272 727 C281 645 348 552 422 572 C458 581 477 621 464 658 C446 716 373 756 309 764 Q310 745 302 738 Q291 725 272 727 Z "/>
      <path fillRule="evenodd" d="M240 758 C179 761 99 805 81 864 C69 904 89 943 128 953 C194 969 266 884 277 796 Q244 798 240 758 Z "/>
      <path fill="var(--logo-slate, #293641)" d="M242 750 C206 743 175 717 178 688 C182 645 254 660 265 729 Q248 735 242 750ZM284 795 C294 850 353 870 366 836 C375 808 344 778 307 772 Q302 788 284 795 Z"/>
      </g>{wordmark && <g transform="translate(40 0)">
      <path fill="var(--logo-ink, #0a0e12)" fillRule="evenodd" d="M571 677 C623 677 660 714 660 765 C660 816 622 854 571 854 C520 854 482 816 482 765 C482 714 519 677 571 677 Z M571 718 C545 718 526 736 526 763 C526 789 544 808 571 808 C597 808 615 789 615 763 C615 736 597 718 571 718 Z M670 681 H736 C792 681 823 714 823 766 C823 818 790 851 736 851 H670 Z M713 719 V808 H736 C762 808 778 791 778 763 C778 735 763 719 737 719 Z M835 681 H956 V719 H880 V745 H952 V785 H881 V851 H835 Z M971 681 H1052 Q1116 681 1116 735 Q1116 777 1077 790 L1121 851 H1065 L1026 792 H1016 V851 H971 Z M1016 718 V755 H1050 Q1072 755 1072 736 Q1072 718 1050 718 Z"/>
      </g>}
    </svg>
  );
}
