import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { loadpdf } from "./loader.js";

export async function splittxt() {
  // Get all extracted PDF documents from the loader
  const all_docs = await loadpdf();

  // Initialize the text splitter
  const text_splitter = new RecursiveCharacterTextSplitter({
    chunkSize: 500,
    chunkOverlap: 100,
  });

  // Store all generated chunks from every PDF
  const splitted_txt = [];

  // OUTER LOOP:
  // Iterates through every PDF document returned by loadpdf().
  // Each document contains its source, total page count and pages array.
  for (const doc of all_docs) {
    // INNER LOOP:
    // Iterates through every page of the currently selected PDF.
    // This allows us to process each page's extracted text independently.
    for (const page of doc.pages) {
      // Split the current page's text into smaller chunks.

      const chunk = await text_splitter.splitText(page.text);

      chunk.forEach((chunk, index) => {
        // Store each chunk along with its original document
        // and page information for future retrieval and citations.
        splitted_txt.push({
          splitted_txt_data: chunk,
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
