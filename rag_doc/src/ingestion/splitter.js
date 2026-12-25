import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { loadpdf } from "./loader.js";

export async function splittxt() {
  // all docs from loader
  const all_docs = await loadpdf();

  // initializing the txt splitter
  const text_splitter = new RecursiveCharacterTextSplitter({
    chunkSize: 500,
    chunkOverlap: 100,
  });

  // split each page txt

  const splitted_txt = [];

  for (const doc of all_docs) {
    for (const page of doc.pages) {
      const chunk = await text_splitter.splitText(page.text);

      chunk.forEach((chunk, index) => {
        splitted_txt.push({
          spiltted_txt_data: chunk,
          metadata: {
            source: doc.source,
            pageNumber: page.pageNumber,
            chunkIndex: index,
          },
        });
      });
    }
  }

  console.log("Total chunks:", splitted_txt.length);
  console.log(splitted_txt[0]);
  return splitted_txt;
}
splittxt();
