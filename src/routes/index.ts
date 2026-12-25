import { Request, Response } from "express";

export const rootHandler = async (_: Request, res: Response) => {
  return res.status(200).send("");
};

export default rootHandler;
