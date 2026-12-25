import { PDFParse } from "pdf-parse";
import fs from "fs/promises";

export async function loadpdf() {
  const files = [
    "./docs/Northstar_Company_Policies.pdf",
    "./docs/The_Last_Train_to_Somewhere.pdf",
    "./docs/V8_Engine_Explained.pdf",
  ];

  const docs = [];

  for (const file of files) {
    //     1. fs.readFile() – Reads the PDF from your filesystem and returns its binary data as a Buffer.
    // 2. new PDFParse() – Initializes a parser with that binary data. It doesn't simply read the buffer; it prepares the PDF parsing operation.
    // 3. .getText() – Processes the PDF and extracts readable text, organized by pages.

    const files_txt_data = await fs.readFile(file);
    const parser_op = new PDFParse({ data: files_txt_data });

    // console.log("1 parser op -> ", parser_op);
    const result = await parser_op.getText();

    docs.push({
      source: file,
      totalPages: result.total,

      pages: result.pages.map((page) => ({
        pageNumber: page.num,
        text: page.text,
      })),
    });

    // console.log("This is the op from loader.js->", result);
    // console.log("Parser txt op result.text-> ", result.text);
    // console.log(
    //   "Parser op for txt of page number of pdf -> ",
    //   result.pages[0].text,
    // );
  }

  // to access the the docs ,docs is an array
  // console.log("this is docs pages ->", docs[0].pages[3].text);

  return docs;
}
loadpdf();
