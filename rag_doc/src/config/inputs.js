import rl from "readline/promises";

const inputs = async () => {
  const readline = rl.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return readline;
};

export default inputs;
