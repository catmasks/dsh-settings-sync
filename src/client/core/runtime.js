// React 只经平台 seed 提供：客户端 bundle 由普通 <script> 注入，不是 ES 模块，
// 所以裸 import 只能指向本仓库自己的文件，react 必须走 require。

import React from "react";

export const h = React.createElement;
export const { useState, useEffect, useCallback, useRef } = React;
