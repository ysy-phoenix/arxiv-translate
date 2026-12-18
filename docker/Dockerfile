FROM texlive/texlive:latest

RUN apt-get -o Acquire::Retries=3 update --error-on=any \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      fonts-noto-cjk poppler-utils \
 && rm -rf /var/lib/apt/lists/* \
 && fc-cache -f \
 && fc-match 'Noto Serif CJK SC' | grep Noto \
 && for tool in latexmk pdflatex xelatex lualatex bibtex biber pdfinfo pdftotext pdftoppm pdffonts; do \
      command -v "$tool" || exit 1; \
    done
